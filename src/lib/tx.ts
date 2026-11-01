import { useCallback, useRef, useState } from 'react'
import type { Abi, Address, Hash, PublicClient } from 'viem'
import { getWalletClient } from 'wagmi/actions'
import { ARC_MIN_MAX_FEE_PER_GAS, isArcChain } from '../shared/chains'
import { describeTxError, type TxErrorKind } from './errors'
import { wagmiConfig, type AppChainId } from './wagmi'

export interface TxStep {
  label: string
  /** Optional precondition check; return false to skip (e.g. allowance already sufficient). */
  needed?: () => Promise<boolean>
  call: {
    address: Address
    abi: Abi
    functionName: string
    args: readonly unknown[]
  }
}

export type StepState = 'pending' | 'skipped' | 'signing' | 'confirming' | 'done' | 'failed'

export interface TxFlowState {
  phase: 'idle' | 'running' | 'success' | 'error'
  steps: { label: string; state: StepState; hash?: Hash }[]
  error: { kind: TxErrorKind; message: string } | null
}

const idle: TxFlowState = { phase: 'idle', steps: [], error: null }

/**
 * Runs one or more contract writes in order: simulate (surfaces revert reasons before the wallet
 * prompt) → wallet signature → wait for receipt → require status success. A ref guard prevents
 * double submission. Failures leave the flow in `error` with a retry that resumes at the failed step.
 */
export function useTxFlow(client: PublicClient | null, chainId: number | undefined) {
  const [state, setState] = useState<TxFlowState>(idle)
  const running = useRef(false)

  const run = useCallback(
    async (steps: TxStep[], onSuccess?: (hashes: Hash[]) => void | Promise<void>, startAt = 0) => {
      if (running.current || !client || !chainId) return
      running.current = true
      const hashes: Hash[] = []
      setState((prev) => ({
        phase: 'running',
        error: null,
        steps: steps.map((s, i) => ({ label: s.label, state: i < startAt ? (prev.steps[i]?.state ?? 'done') : 'pending', hash: prev.steps[i]?.hash })),
      }))
      const mark = (i: number, patch: Partial<TxFlowState['steps'][number]>) =>
        setState((s) => ({ ...s, steps: s.steps.map((x, j) => (j === i ? { ...x, ...patch } : x)) }))
      try {
        const wallet = await getWalletClient(wagmiConfig, { chainId: chainId as AppChainId })
        const account = wallet.account.address
        for (let i = startAt; i < steps.length; i++) {
          const step = steps[i]
          if (step.needed && !(await step.needed())) {
            mark(i, { state: 'skipped' })
            continue
          }
          mark(i, { state: 'signing' })
          const { request } = await client.simulateContract({ ...step.call, account } as never)
          let fees = {}
          if (isArcChain(chainId)) {
            const est = await client.estimateFeesPerGas()
            const maxFeePerGas = est.maxFeePerGas > ARC_MIN_MAX_FEE_PER_GAS ? est.maxFeePerGas : ARC_MIN_MAX_FEE_PER_GAS * 2n
            fees = { maxFeePerGas, maxPriorityFeePerGas: est.maxPriorityFeePerGas ?? 1_000_000_000n }
          }
          const hash = await wallet.writeContract({ ...(request as object), ...fees } as never)
          mark(i, { state: 'confirming', hash })
          const receipt = await client.waitForTransactionReceipt({ hash, timeout: 120_000 })
          if (receipt.status !== 'success') throw new Error('Transaction reverted on-chain.')
          hashes.push(hash)
          mark(i, { state: 'done' })
        }
        // Post-confirmation work (refresh, navigation) must never turn a confirmed tx into an "error".
        try {
          await onSuccess?.(hashes)
        } catch (e) {
          console.warn('post-confirmation handler failed', e)
        }
        setState((s) => ({ ...s, phase: 'success' }))
      } catch (err) {
        const error = describeTxError(err)
        setState((s) => ({
          ...s,
          phase: 'error',
          error,
          steps: s.steps.map((x) => (x.state === 'signing' || x.state === 'confirming' ? { ...x, state: 'failed' } : x)),
        }))
      } finally {
        running.current = false
      }
    },
    [client, chainId],
  )

  const firstUnfinished = state.steps.findIndex((s) => s.state !== 'done' && s.state !== 'skipped')
  const reset = useCallback(() => setState(idle), [])
  return { state, run, reset, resumeIndex: firstUnfinished < 0 ? 0 : firstUnfinished, busy: state.phase === 'running' }
}
