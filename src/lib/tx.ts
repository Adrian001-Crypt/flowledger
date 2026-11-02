import { useCallback, useRef, useState } from 'react'
import { type Abi, type Address, type Hash, type PublicClient, type ReplacementReturnType } from 'viem'
import { getWalletClient } from 'wagmi/actions'
import { formatUsdc, NATIVE_TO_ERC20_FACTOR, nativeToUsdcUnits } from '../shared/amounts'
import { ARC_MIN_MAX_FEE_PER_GAS, isArcChain } from '../shared/chains'
import { describeTxError, type TxErrorKind } from './errors'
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

/** `unconfirmed`: may have been broadcast, but no receipt yet. It may still confirm, so it must never be resent. */
export type StepState = 'pending' | 'skipped' | 'signing' | 'confirming' | 'unconfirmed' | 'done' | 'failed'

export interface TxFlowState {
  /** `resumable`: an earlier step confirmed after a status check; the rest waits for an explicit Continue. */
  phase: 'idle' | 'running' | 'unconfirmed' | 'resumable' | 'success' | 'error'
  steps: { label: string; state: StepState; hash?: Hash }[]
  error: { kind: TxErrorKind; message: string } | null
  /** Set when the pending record could only be kept in memory: reloading would lose the protection. */
  notice?: string
}

const idle: TxFlowState = { phase: 'idle', steps: [], error: null }
const RECEIPT_TIMEOUT_MS = 120_000

export const UNCONFIRMED_MESSAGE =
  'The transaction was sent, but no confirmation has arrived yet. It may still confirm, so FlowLedger will not send it again. Check its status, or look it up in the explorer.'
export const NO_HASH_MESSAGE =
  'The connection failed while your wallet was sending, and no transaction hash came back, so FlowLedger cannot tell whether it was sent. Check your wallet’s activity. Nothing else is sent from this wallet until you dismiss it.'
export const FLOW_CHANGED_MESSAGE =
  'The connected wallet or network changed since this action started. Close this dialog and start again, so the remaining steps are reviewed for the wallet that will sign them.'
export const STORAGE_MESSAGE =
  'This browser is not letting FlowLedger save pending transactions (site storage is blocked or full), so a lost confirmation could not be recovered. Allow site storage and try again.'
const MEMORY_ONLY_NOTICE = 'This transaction could not be saved in browser storage. Do not reload or close this page until it confirms; otherwise the duplicate-payment protection is lost.'

/** The receipt shows the outcome: the step did not happen. */
class StepFailed extends Error {}

const sameAddress = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

interface FlowCtx {
  steps: TxStep[]
  onSuccess?: (hashes: Hash[]) => void | Promise<void>
  account: Address
  chainId: number
  hashes: Hash[]
  unconfirmed?: { index: number; id: string; hash?: Hash }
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
 * - A wallet replacement counts as success only when it is the same call at a different fee.
 */
export function useTxFlow(client: PublicClient | null, chainId: number | undefined, actionTitle = 'FlowLedger action') {
  const [state, setState] = useState<TxFlowState>(idle)
  const running = useRef(false)
  const ctx = useRef<FlowCtx | null>(null)

  const mark = useCallback(
    (i: number, patch: Partial<TxFlowState['steps'][number]>) => setState((s) => ({ ...s, steps: s.steps.map((x, j) => (j === i ? { ...x, ...patch } : x)) })),
    [],
  )

  /** Wait for a receipt; clears the pending record once the outcome is known. Returns the hash that was mined. */
  const confirm = useCallback(
    async (hash: Hash, id: string): Promise<Hash> => {
      let replaced: ReplacementReturnType | null = null
      const receipt = await client!.waitForTransactionReceipt({ hash, timeout: RECEIPT_TIMEOUT_MS, onReplaced: (r) => (replaced = r) })
      removePending(id)
      const r = replaced as ReplacementReturnType | null
      if (r && r.reason !== 'repriced') {
        throw new StepFailed(
          r.reason === 'cancelled'
            ? 'Your wallet cancelled this transaction (replaced it with an empty one). This step did not happen.'
            : 'Your wallet replaced this transaction with a different one. This step did not happen; check your wallet activity before trying again.',
        )
      }
      if (receipt.status !== 'success') throw new StepFailed('Transaction reverted on-chain. No funds moved in this step.')
      return r ? r.transaction.hash : hash
    },
    [client],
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
      let inFlight: { index: number; id: string; hash?: Hash } | null = null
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
          if (!savePending(entry)) setState((s) => ({ ...s, notice: MEMORY_ONLY_NOTICE }))
          inFlight = { index: i, id: entry.id }
          let hash: Hash
          try {
            hash = await wallet.writeContract({ ...(request as object), ...fees } as never)
          } catch (e) {
            // A rejection or a wallet-side check means nothing was sent. A dropped connection may have
            // happened after the broadcast, so that intent stays until the user checks their wallet.
            const kind = describeTxError(e).kind
            if (kind !== 'network' && kind !== 'timeout') {
              removePending(entry.id)
              inFlight = null
            }
            throw e
          }
          inFlight.hash = hash
          if (!savePending({ ...entry, hash })) setState((s) => ({ ...s, notice: MEMORY_ONLY_NOTICE }))
          mark(i, { state: 'confirming', hash })
          const mined = await confirm(hash, entry.id)
          inFlight = null
          c.hashes.push(mined)
          mark(i, { state: 'done', hash: mined })
        }
        await finish(c)
      } catch (err) {
        if (inFlight && !(err instanceof StepFailed)) {
          // Possibly sent but not confirmed (timeout, RPC error, lost connection): unknown, not failed.
          c.unconfirmed = inFlight
          mark(inFlight.index, { state: 'unconfirmed' })
          const message = inFlight.hash ? UNCONFIRMED_MESSAGE : NO_HASH_MESSAGE
          setState((s) => ({ ...s, phase: 'unconfirmed', error: { kind: 'timeout', message } }))
          return
        }
        fail(err)
      }
    },
    [client, confirm, mark, actionTitle, finish, fail],
  )

  const run = useCallback(
    async (steps: TxStep[], onSuccess?: (hashes: Hash[]) => void | Promise<void>, startAt = 0) => {
      if (running.current || !client || !chainId) return
      running.current = true
      const prev = ctx.current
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
    try {
      if (!u.hash) {
        // No hash to look up. It stays blocking until the user dismisses it after checking the wallet.
        if (readPending().some((t) => t.id === u.id)) return
        c.unconfirmed = undefined
        mark(u.index, { state: 'failed' })
        setState((s) => ({ ...s, phase: 'error', error: { kind: 'unknown', message: 'You dismissed this step as not sent. Nothing was confirmed for it; you can retry.' } }))
        return
      }
      setState((s) => ({ ...s, phase: 'running', error: null }))
      mark(u.index, { state: 'confirming' })
      const mined = await confirm(u.hash, u.id)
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
      } else {
        mark(u.index, { state: 'unconfirmed' })
        setState((s) => ({ ...s, phase: 'unconfirmed', error: { kind: 'timeout', message: UNCONFIRMED_MESSAGE } }))
      }
    } finally {
      running.current = false
    }
  }, [client, confirm, mark, finish])

  const firstUnfinished = state.steps.findIndex((s) => s.state !== 'done' && s.state !== 'skipped')
  const reset = useCallback(() => {
    ctx.current = null
    setState(idle)
  }, [])
  return { state, run, checkAgain, reset, resumeIndex: firstUnfinished < 0 ? 0 : firstUnfinished, busy: state.phase === 'running' }
}
