import { useCallback, useRef, useState } from 'react'
import { type Abi, type Address, type Hash, type PublicClient } from 'viem'
import { getWalletClient } from 'wagmi/actions'
import { formatUsdc, NATIVE_TO_ERC20_FACTOR, nativeToUsdcUnits } from '../shared/amounts'
import { ARC_MIN_MAX_FEE_PER_GAS, isArcChain } from '../shared/chains'
import { describeTxError, type TxErrorKind } from './errors'
import { addPending, pendingFor, readPending, removePending } from './pendingTx'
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

/** `unconfirmed`: broadcast, but no receipt yet. It may still confirm, so it must never be resent. */
export type StepState = 'pending' | 'skipped' | 'signing' | 'confirming' | 'unconfirmed' | 'done' | 'failed'

export interface TxFlowState {
  phase: 'idle' | 'running' | 'unconfirmed' | 'success' | 'error'
  steps: { label: string; state: StepState; hash?: Hash }[]
  error: { kind: TxErrorKind; message: string } | null
}

const idle: TxFlowState = { phase: 'idle', steps: [], error: null }
const RECEIPT_TIMEOUT_MS = 120_000

export const UNCONFIRMED_MESSAGE =
  'The transaction was sent, but no confirmation has arrived yet. It may still confirm, so FlowLedger will not send it again. Check its status, or look it up in the explorer.'

/**
 * Runs one or more contract writes in order: simulate (surfaces revert reasons before the wallet
 * prompt) → wallet signature → wait for receipt → require status success.
 *
 * Every broadcast hash is recorded in the pending store (see pendingTx.ts) until its receipt is seen.
 * A step whose receipt does not arrive (timeout, RPC failure) becomes `unconfirmed`: the only way
 * forward is `checkAgain`, which looks up that same hash. Nothing is resent while a transaction from
 * this account on this chain is unresolved, across dialogs, reloads and tabs.
 */
export function useTxFlow(client: PublicClient | null, chainId: number | undefined, actionTitle = 'FlowLedger action') {
  const [state, setState] = useState<TxFlowState>(idle)
  const running = useRef(false)
  const ctx = useRef<{ steps: TxStep[]; onSuccess?: (hashes: Hash[]) => void | Promise<void>; hashes: Hash[]; unconfirmed?: { index: number; hash: Hash } } | null>(null)

  const mark = useCallback(
    (i: number, patch: Partial<TxFlowState['steps'][number]>) => setState((s) => ({ ...s, steps: s.steps.map((x, j) => (j === i ? { ...x, ...patch } : x)) })),
    [],
  )

  /** Wait for a receipt; on success clear it from the pending store. Throws on revert. */
  const confirm = useCallback(
    async (hash: Hash) => {
      const receipt = await client!.waitForTransactionReceipt({ hash, timeout: RECEIPT_TIMEOUT_MS })
      removePending(hash)
      if (receipt.status !== 'success') throw new Error('Transaction reverted on-chain. No funds moved in this step.')
    },
    [client],
  )

  const execute = useCallback(
    async (startAt: number) => {
      const c = ctx.current!
      let broadcast: { index: number; hash: Hash } | null = null
      try {
        const wallet = await getWalletClient(wagmiConfig, { chainId: chainId as AppChainId })
        const account = wallet.account.address
        for (let i = startAt; i < c.steps.length; i++) {
          const step = c.steps[i]
          if (pendingFor(readPending(), chainId, account).length) {
            throw new Error('A transaction from this wallet is still unconfirmed. Resolve it first so nothing is sent twice.')
          }
          if (step.needed && !(await step.needed())) {
            mark(i, { state: 'skipped' })
            continue
          }
          mark(i, { state: 'signing' })
          const { request } = await client!.simulateContract({ ...step.call, account } as never)
          let fees = {}
          if (isArcChain(chainId!)) {
            const est = await client!.estimateFeesPerGas()
            const maxFeePerGas = est.maxFeePerGas > ARC_MIN_MAX_FEE_PER_GAS ? est.maxFeePerGas : ARC_MIN_MAX_FEE_PER_GAS * 2n
            fees = { maxFeePerGas, maxPriorityFeePerGas: est.maxPriorityFeePerGas ?? 1_000_000_000n }
            // Re-check right before signing: worst-case gas plus the USDC this call moves must fit in
            // the one USDC balance (18-decimal native view), or the transaction would fail on-chain.
            const [gas, native] = await Promise.all([client!.estimateContractGas({ ...step.call, account } as never), client!.getBalance({ address: account })])
            const needed = gas * maxFeePerGas + (step.spendsUsdc ?? 0n) * NATIVE_TO_ERC20_FACTOR
            if (native < needed) throw new Error(`Not enough USDC for this step including gas: needs about ${formatUsdc(nativeToUsdcUnits(needed))}, wallet has ${formatUsdc(nativeToUsdcUnits(native))}.`)
          }
          const hash = await wallet.writeContract({ ...(request as object), ...fees } as never)
          broadcast = { index: i, hash }
          addPending({ hash, chainId: chainId!, account, to: step.call.address, functionName: step.call.functionName, label: step.label, action: actionTitle, createdAt: Date.now() })
          mark(i, { state: 'confirming', hash })
          await confirm(hash)
          broadcast = null
          c.hashes.push(hash)
          mark(i, { state: 'done' })
        }
        // Post-confirmation work (refresh, navigation) must never turn a confirmed tx into an "error".
        try {
          await c.onSuccess?.(c.hashes)
        } catch (e) {
          console.warn('post-confirmation handler failed', e)
        }
        setState((s) => ({ ...s, phase: 'success' }))
      } catch (err) {
        const reverted = err instanceof Error && err.message.startsWith('Transaction reverted')
        if (broadcast && !reverted) {
          // Sent but not confirmed (timeout or RPC error): the outcome is unknown, not a failure.
          c.unconfirmed = broadcast
          mark(broadcast.index, { state: 'unconfirmed' })
          setState((s) => ({ ...s, phase: 'unconfirmed', error: { kind: 'timeout', message: UNCONFIRMED_MESSAGE } }))
          return
        }
        const error = reverted ? { kind: 'revert' as const, message: (err as Error).message } : describeTxError(err)
        setState((s) => ({
          ...s,
          phase: 'error',
          error,
          steps: s.steps.map((x) => (x.state === 'signing' || x.state === 'confirming' ? { ...x, state: 'failed' } : x)),
        }))
      }
    },
    [chainId, client, confirm, mark, actionTitle],
  )

  const run = useCallback(
    async (steps: TxStep[], onSuccess?: (hashes: Hash[]) => void | Promise<void>, startAt = 0) => {
      if (running.current || !client || !chainId) return
      running.current = true
      const prev = ctx.current
      ctx.current = { steps, onSuccess, hashes: startAt > 0 && prev ? prev.hashes : [] }
      setState((p) => ({
        phase: 'running',
        error: null,
        steps: steps.map((s, i) => ({ label: s.label, state: i < startAt ? (p.steps[i]?.state ?? 'done') : 'pending', hash: i < startAt ? p.steps[i]?.hash : undefined })),
      }))
      try {
        await execute(startAt)
      } finally {
        running.current = false
      }
    },
    [client, chainId, execute],
  )

  /** Look up the unconfirmed transaction again. Continues with the remaining steps once it confirms. */
  const checkAgain = useCallback(async () => {
    const c = ctx.current
    if (running.current || !c?.unconfirmed || !client) return
    running.current = true
    const { index, hash } = c.unconfirmed
    setState((s) => ({ ...s, phase: 'running', error: null }))
    mark(index, { state: 'confirming' })
    try {
      await confirm(hash)
      c.unconfirmed = undefined
      c.hashes.push(hash)
      mark(index, { state: 'done' })
      await execute(index + 1)
    } catch (err) {
      if (!(err instanceof Error && err.message.startsWith('Transaction reverted'))) {
        mark(index, { state: 'unconfirmed' })
        setState((s) => ({ ...s, phase: 'unconfirmed', error: { kind: 'timeout', message: UNCONFIRMED_MESSAGE } }))
      } else {
        c.unconfirmed = undefined
        mark(index, { state: 'failed' })
        setState((s) => ({ ...s, phase: 'error', error: { kind: 'revert', message: err.message } }))
      }
    } finally {
      running.current = false
    }
  }, [client, confirm, execute, mark])

  const firstUnfinished = state.steps.findIndex((s) => s.state !== 'done' && s.state !== 'skipped')
  const reset = useCallback(() => {
    ctx.current = null
    setState(idle)
  }, [])
  return { state, run, checkAgain, reset, resumeIndex: firstUnfinished < 0 ? 0 : firstUnfinished, busy: state.phase === 'running' }
}
