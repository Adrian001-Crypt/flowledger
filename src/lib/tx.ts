import { useCallback, useRef, useState } from 'react'
import { type Abi, type Address, type Hash, type PublicClient, type ReplacementReturnType } from 'viem'
import { getWalletClient } from 'wagmi/actions'
import { formatUsdc, NATIVE_TO_ERC20_FACTOR, nativeToUsdcUnits } from '../shared/amounts'
import { ARC_MIN_MAX_FEE_PER_GAS, isArcChain } from '../shared/chains'
import { describeTxError, isUserRejection, type TxErrorKind } from './errors'
import { newPendingId, pendingFor, readPending, removePending, savePending, storageWorks, withSendLock, type PendingTx } from './pendingTx'
import { wagmiConfig, type AppChainId } from './wagmi'

export interface TxStep {
  label: string
  /** Optional precondition check; return false to skip (e.g. allowance already sufficient). */
  needed?: () => Promise<boolean>
  /** USDC (6 decimals) this call moves out of the wallet. On Arc it shares the balance that pays gas. */
  spendsUsdc?: bigint
  call: {
    address: Address
    abi: Abi
    functionName: string
    args: readonly unknown[]
  }
}

/**
 * `unconfirmed`: may have been broadcast, but no receipt yet. It may still confirm, so it must never be resent.
 * `replaced`: a different transaction was mined in its place; whether it did the same thing is not determined.
 */
export type StepState = 'pending' | 'skipped' | 'signing' | 'confirming' | 'unconfirmed' | 'replaced' | 'done' | 'failed'

export interface TxFlowState {
  /**
   * `resumable`: an earlier step confirmed after a status check; the rest waits for an explicit Continue.
   * `review`: a replacement with different calldata was mined; sending stays blocked until the user dismisses it.
   * `reviewed`: the user dismissed it. The outcome is still undetermined, so this flow is closed: no retry and
   * no further steps. A payment that is still needed starts again as a new action.
   */
  phase: 'idle' | 'running' | 'unconfirmed' | 'review' | 'reviewed' | 'resumable' | 'success' | 'error'
  steps: { label: string; state: StepState; hash?: Hash }[]
  error: { kind: TxErrorKind; message: string } | null
  /** Set while a replacement is under review (or was reviewed): the original and the mined replacement. */
  replacement?: { label: string; original: Hash; replacement: Hash }
  /** Set when part of the pending record could only be kept in memory. */
  notice?: string
}

const idle: TxFlowState = { phase: 'idle', steps: [], error: null }
const RECEIPT_TIMEOUT_MS = 120_000

export const UNCONFIRMED_MESSAGE =
  'The transaction was sent, but no confirmation has arrived yet. It may still confirm, so FlowLedger will not send it again. Check its status, or look it up in the explorer.'
export const NO_HASH_MESSAGE =
  'Your wallet returned an error instead of a transaction hash, so FlowLedger cannot tell whether it was sent (a dropped connection can happen after the broadcast). Check your wallet’s activity. Nothing else is sent from this wallet until you dismiss it.'
export const REVIEWED_MESSAGE =
  'This action was closed after you reviewed a replacement transaction, so it cannot be retried. If the payment is still needed, start a new action from the page.'
export const REPLACED_MESSAGE =
  'Your wallet replaced this transaction with a different one, and the replacement was mined. FlowLedger cannot tell whether it made the same payment, so this step is not counted as done or as failed. Open the replacement in the explorer; nothing else is sent from this wallet until you dismiss it.'
export const FLOW_CHANGED_MESSAGE =
  'The connected wallet or network changed since this action started. Close this dialog and start again, so the remaining steps are reviewed for the wallet that will sign them.'
export const STORAGE_MESSAGE =
  'This browser is not letting FlowLedger save pending transactions (site storage is blocked or full), so a lost confirmation could not be recovered. Allow site storage and try again.'
const REPLACEMENT_MEMORY_NOTICE =
  'The replacement link could not be saved in browser storage. The original transaction record is still stored and still blocks new sends, but after a reload only the original hash would be shown, so note the replacement link above.'
const MEMORY_ONLY_NOTICE =
  'The transaction hash could not be saved in browser storage. Reloading still blocks new sends from this wallet, but FlowLedger would no longer know which hash to check, so keep this page open until it confirms.'

/** The receipt shows the outcome: the step did not happen. */
class StepFailed extends Error {}
/** A different transaction took this one's place and was mined: the outcome needs the user's review. */
class StepReplaced extends Error {
  constructor(readonly hash: Hash) {
    super(REPLACED_MESSAGE)
  }
}

const sameAddress = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

interface FlowCtx {
  steps: TxStep[]
  onSuccess?: (hashes: Hash[]) => void | Promise<void>
  account: Address
  chainId: number
  hashes: Hash[]
  /** `replaced`: another transaction was mined in its place; only a dismissal (after review) clears it. */
  unconfirmed?: { index: number; entry: PendingTx; replaced?: true }
  /** Set once a replacement was dismissed after review: this flow can never send again. */
  closed?: true
}

/**
 * Runs one or more contract writes in order: simulate (surfaces revert reasons before the wallet
 * prompt) → wallet signature → wait for receipt → require status success.
 *
 * Safety rules, in order of importance:
 * - The whole flow holds a cross-tab lock for the wallet + chain, and refuses to start while any
 *   transaction from that wallet is unresolved (pendingTx.ts), across dialogs, reloads and tabs.
 * - A signing intent is recorded before the wallet prompt and gets its hash when one comes back, so a
 *   crash or lost connection mid-signature still blocks a resend.
 * - A step without a receipt becomes `unconfirmed`; the only way forward is `checkAgain`, which looks
 *   up that same hash and never sends anything itself.
 * - The flow is bound to the account and chain it started with; any later step or resume refuses to
 *   continue with a different wallet or network.
 * - Once the wallet has been called, only an explicit rejection proves nothing was sent; any other
 *   error keeps the intent. If the intent cannot be saved, the wallet is never called.
 * - A wallet replacement counts as success only when it is the same call at a different fee; an
 *   empty cancel counts as not done; any other replacement waits for the user to review it.
 */
export function useTxFlow(client: PublicClient | null, chainId: number | undefined, actionTitle = 'FlowLedger action') {
  const [state, setState] = useState<TxFlowState>(idle)
  const running = useRef(false)
  const ctx = useRef<FlowCtx | null>(null)

  const mark = useCallback(
    (i: number, patch: Partial<TxFlowState['steps'][number]>) => setState((s) => ({ ...s, steps: s.steps.map((x, j) => (j === i ? { ...x, ...patch } : x)) })),
    [],
  )

  /**
   * Wait for a receipt of `entry.hash`. Clears the pending record once the outcome is known and returns
   * the hash that was mined; a replacement whose effect is unclear keeps it (StepReplaced).
   */
  const confirm = useCallback(
    async (entry: PendingTx & { hash: Hash }): Promise<Hash> => {
      let replaced: ReplacementReturnType | null = null
      const receipt = await client!.waitForTransactionReceipt({ hash: entry.hash, timeout: RECEIPT_TIMEOUT_MS, onReplaced: (r) => (replaced = r) })
      const r = replaced as ReplacementReturnType | null
      if (r && r.reason !== 'repriced') {
        const emptyCancel = r.reason === 'cancelled' && (r.transaction.input ?? '0x') === '0x'
        if (receipt.status === 'success' && !emptyCancel) {
          // Different calldata can still pay (e.g. the same split with another reference), so this is
          // neither done nor failed until the user has looked at the replacement.
          if (!savePending({ ...entry, replacedBy: r.transaction.hash })) setState((s) => ({ ...s, notice: REPLACEMENT_MEMORY_NOTICE }))
          throw new StepReplaced(r.transaction.hash)
        }
        removePending(entry.id)
        throw new StepFailed(
          emptyCancel
            ? 'Your wallet cancelled this transaction (replaced it with an empty transfer to yourself). This step did not happen.'
            : 'Your wallet replaced this transaction with a different one, and the replacement reverted. Nothing changed in this step.',
        )
      }
      removePending(entry.id)
      if (receipt.status !== 'success') throw new StepFailed('Transaction reverted on-chain. No funds moved in this step.')
      return r ? r.transaction.hash : entry.hash
    },
    [client],
  )

  const holdUnconfirmed = useCallback(
    (c: FlowCtx, u: NonNullable<FlowCtx['unconfirmed']>, message: string) => {
      c.unconfirmed = u
      mark(u.index, { state: 'unconfirmed' })
      setState((s) => ({ ...s, phase: 'unconfirmed', error: { kind: 'timeout', message } }))
    },
    [mark],
  )

  /** A replacement with different calldata was mined: neither done nor failed until the user has reviewed it. */
  const holdForReview = useCallback(
    (c: FlowCtx, u: NonNullable<FlowCtx['unconfirmed']>, replacement: Hash) => {
      c.unconfirmed = { ...u, replaced: true }
      mark(u.index, { state: 'replaced', hash: replacement })
      setState((s) => ({
        ...s,
        phase: 'review',
        error: null,
        replacement: { label: c.steps[u.index].label, original: u.entry.hash!, replacement },
      }))
    },
    [mark],
  )

  const finish = useCallback(async (c: FlowCtx) => {
    // Post-confirmation work (refresh, navigation) must never turn a confirmed tx into an "error".
    try {
      await c.onSuccess?.(c.hashes)
    } catch (e) {
      console.warn('post-confirmation handler failed', e)
    }
    setState((s) => ({ ...s, phase: 'success' }))
  }, [])

  const fail = useCallback((err: unknown) => {
    const error = err instanceof StepFailed ? { kind: 'revert' as const, message: err.message } : describeTxError(err)
    setState((s) => ({
      ...s,
      phase: 'error',
      error,
      steps: s.steps.map((x) => (x.state === 'signing' || x.state === 'confirming' ? { ...x, state: 'failed' } : x)),
    }))
  }, [])

  const execute = useCallback(
    async (startAt: number) => {
      const c = ctx.current!
      let inFlight: { index: number; entry: PendingTx } | null = null
      try {
        for (let i = startAt; i < c.steps.length; i++) {
          const step = c.steps[i]
          // Re-read the wallet before every step: it must still be the account and chain the flow started with.
          const wallet = await getWalletClient(wagmiConfig, { chainId: c.chainId as AppChainId })
          if (!sameAddress(wallet.account.address, c.account) || (wallet.chain && wallet.chain.id !== c.chainId)) throw new Error(FLOW_CHANGED_MESSAGE)
          if (pendingFor(readPending(), c.chainId, c.account).length) {
            throw new Error('A transaction from this wallet is still unconfirmed. Resolve it first so nothing is sent twice.')
          }
          if (step.needed && !(await step.needed())) {
            mark(i, { state: 'skipped' })
            continue
          }
          mark(i, { state: 'signing' })
          const { request } = await client!.simulateContract({ ...step.call, account: c.account } as never)
          let fees = {}
          if (isArcChain(c.chainId)) {
            const est = await client!.estimateFeesPerGas()
            const maxFeePerGas = est.maxFeePerGas > ARC_MIN_MAX_FEE_PER_GAS ? est.maxFeePerGas : ARC_MIN_MAX_FEE_PER_GAS * 2n
            // The checked gas limit is also the one sent, so the check below is the real worst case
            // (unless the wallet overrides it).
            const gas = ((await client!.estimateContractGas({ ...step.call, account: c.account } as never)) * 12n) / 10n
            fees = { maxFeePerGas, maxPriorityFeePerGas: est.maxPriorityFeePerGas ?? 1_000_000_000n, gas }
            // Right before signing: worst-case gas plus the USDC this call moves must fit in the one
            // USDC balance (18-decimal native view), or the transaction would fail on-chain.
            const native = await client!.getBalance({ address: c.account })
            const needed = gas * maxFeePerGas + (step.spendsUsdc ?? 0n) * NATIVE_TO_ERC20_FACTOR
            if (native < needed) throw new Error(`Not enough USDC for this step including gas: needs about ${formatUsdc(nativeToUsdcUnits(needed))}, wallet has ${formatUsdc(nativeToUsdcUnits(native))}.`)
          }

          const entry: PendingTx = { id: newPendingId(), chainId: c.chainId, account: c.account, to: step.call.address, functionName: step.call.functionName, label: step.label, action: actionTitle, createdAt: Date.now() }
          // Nothing has been sent yet: if the intent cannot be stored where other tabs and a reload see
          // it, stop here rather than rely on this page's memory.
          if (!savePending(entry)) {
            removePending(entry.id)
            throw new Error(STORAGE_MESSAGE)
          }
          inFlight = { index: i, entry }
          let hash: Hash
          try {
            hash = await wallet.writeContract({ ...(request as object), ...fees } as never)
          } catch (e) {
            // Only an explicit rejection proves nothing went out. Any other error (disconnect, internal
            // RPC error, an unrecognised wallet error) may come after the broadcast, so the intent stays.
            if (isUserRejection(e)) {
              removePending(entry.id)
              inFlight = null
            }
            throw e
          }
          const sent = { ...entry, hash }
          inFlight.entry = sent
          // If this write fails, the stored intent (without hash) still blocks; memory keeps the hash.
          if (!savePending(sent)) setState((s) => ({ ...s, notice: MEMORY_ONLY_NOTICE }))
          mark(i, { state: 'confirming', hash })
          const mined = await confirm(sent)
          inFlight = null
          c.hashes.push(mined)
          mark(i, { state: 'done', hash: mined })
        }
        await finish(c)
      } catch (err) {
        if (inFlight && err instanceof StepReplaced) return holdForReview(c, inFlight, err.hash)
        if (inFlight && !(err instanceof StepFailed)) {
          // Possibly sent but not confirmed (timeout, RPC error, lost connection): unknown, not failed.
          return holdUnconfirmed(c, inFlight, inFlight.entry.hash ? UNCONFIRMED_MESSAGE : NO_HASH_MESSAGE)
        }
        fail(err)
      }
    },
    [client, confirm, mark, actionTitle, finish, fail, holdUnconfirmed, holdForReview],
  )

  const run = useCallback(
    async (steps: TxStep[], onSuccess?: (hashes: Hash[]) => void | Promise<void>, startAt = 0) => {
      if (running.current || !client || !chainId) return
      const prev = ctx.current
      if (prev?.closed) {
        // Closed after a replacement review: stay closed (no error phase, so no Retry). Only a reset starts anew.
        setState((st) => ({ ...st, notice: REVIEWED_MESSAGE }))
        return
      }
      running.current = true
      setState((p) => ({
        phase: 'running',
        error: null,
        notice: p.notice,
        steps: steps.map((s, i) => ({ label: s.label, state: i < startAt ? (p.steps[i]?.state ?? 'done') : 'pending', hash: i < startAt ? p.steps[i]?.hash : undefined })),
      }))
      try {
        const account = (await getWalletClient(wagmiConfig, { chainId: chainId as AppChainId })).account.address
        if (startAt > 0 && prev && (!sameAddress(prev.account, account) || prev.chainId !== chainId)) throw new Error(FLOW_CHANGED_MESSAGE)
        if (!storageWorks()) throw new Error(STORAGE_MESSAGE)
        ctx.current = { steps, onSuccess, account, chainId, hashes: startAt > 0 && prev ? prev.hashes : [] }
        await withSendLock(chainId, account, () => execute(startAt))
      } catch (err) {
        fail(err)
      } finally {
        running.current = false
      }
    },
    [client, chainId, execute, fail],
  )

  /**
   * Look up the unconfirmed transaction again. Never sends: if it confirms and steps remain, the flow
   * waits in `resumable` for an explicit Continue (which re-checks wallet and network).
   */
  const checkAgain = useCallback(async () => {
    const c = ctx.current
    if (running.current || !c?.unconfirmed || !client) return
    running.current = true
    const u = c.unconfirmed
    const hash = u.entry.hash
    try {
      if (!hash || u.replaced) {
        // Nothing FlowLedger can look up settles it. It blocks until the user dismisses it after checking
        // (in this dialog, another dialog or another tab).
        if (readPending().some((t) => t.id === u.entry.id)) return
        c.unconfirmed = undefined
        if (u.replaced) {
          // Dismissing only ends the block. It says nothing about whether the payment happened, so the
          // step stays `replaced` and this flow is closed rather than offered as a retry.
          c.closed = true
          setState((s) => ({ ...s, phase: 'reviewed', error: null }))
          return
        }
        mark(u.index, { state: 'failed' })
        setState((s) => ({ ...s, phase: 'error', error: { kind: 'unknown', message: 'You dismissed this step as not sent. Nothing was confirmed for it; you can retry.' } }))
        return
      }
      setState((s) => ({ ...s, phase: 'running', error: null }))
      mark(u.index, { state: 'confirming' })
      const mined = await confirm({ ...u.entry, hash })
      c.unconfirmed = undefined
      c.hashes.push(mined)
      mark(u.index, { state: 'done', hash: mined })
      if (u.index + 1 < c.steps.length) setState((s) => ({ ...s, phase: 'resumable', error: null }))
      else await finish(c)
    } catch (err) {
      if (err instanceof StepFailed) {
        c.unconfirmed = undefined
        mark(u.index, { state: 'failed' })
        setState((s) => ({ ...s, phase: 'error', error: { kind: 'revert', message: err.message } }))
      } else if (err instanceof StepReplaced) {
        holdForReview(c, u, err.hash)
      } else {
        holdUnconfirmed(c, u, UNCONFIRMED_MESSAGE)
      }
    } finally {
      running.current = false
    }
  }, [client, confirm, mark, finish, holdUnconfirmed, holdForReview])

  const firstUnfinished = state.steps.findIndex((s) => s.state !== 'done' && s.state !== 'skipped')
  const reset = useCallback(() => {
    ctx.current = null
    setState(idle)
  }, [])
  return { state, run, checkAgain, reset, resumeIndex: firstUnfinished < 0 ? 0 : firstUnfinished, busy: state.phase === 'running' }
}
