import { useEffect, type ReactNode } from 'react'
import type { Hash } from 'viem'
import { useConnection } from 'wagmi'
import { useApp } from '../lib/app'
import { useTxFlow, type TxStep } from '../lib/tx'
import { useActionGate } from './wallet'
import { Button, Modal, Notice, TxProgress } from './ui'

/**
 * Standard pattern for every on-chain action:
 * summary → confirm → per-step wallet signature → confirmation → refresh, with
 * rejection/failure recovery (retry resumes at the failed step) and double-submit protection.
 */
export function ActionDialog({ open, onOpenChange, title, description, summary, steps, confirmLabel, onSuccess, warning, danger }: {
  open: boolean
  onOpenChange: (o: boolean) => void
  title: string
  description?: ReactNode
  summary: ReactNode
  steps: () => TxStep[] | null
  confirmLabel: string
  onSuccess?: (hashes: Hash[]) => void | Promise<void>
  warning?: ReactNode
  danger?: boolean
}) {
  const { publicClient, refresh, expectedChain } = useApp()
  const { chainId } = useConnection()
  const gate = useActionGate()
  const flow = useTxFlow(publicClient, chainId ?? expectedChain?.id)

  useEffect(() => {
    if (!open) flow.reset()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const start = (resume = false) => {
    const s = steps()
    if (!s) return
    flow.run(
      s,
      async (hashes) => {
        await refresh()
        await onSuccess?.(hashes)
      },
      resume ? flow.resumeIndex : 0,
    )
  }

  const { phase } = flow.state
  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={description}
      locked={flow.busy}
      wide
      footer={
        phase === 'success' ? (
          <Button variant="primary" onClick={() => onOpenChange(false)}>Done</Button>
        ) : phase === 'error' ? (
          <>
            <Button variant="ghost" onClick={() => onOpenChange(false)}>Close</Button>
            <Button variant="primary" onClick={() => start(true)} disabled={!gate.ok}>Retry</Button>
          </>
        ) : (
          <>
            <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={flow.busy}>Cancel</Button>
            <Button variant={danger ? 'danger' : 'accent'} onClick={() => start(false)} loading={flow.busy} disabled={!gate.ok || flow.busy}>
              {flow.busy ? 'Waiting…' : confirmLabel}
            </Button>
          </>
        )
      }
    >
      <div className="space-y-4">
        <dl className="divide-y divide-ink-100 rounded-lg border border-ink-100 bg-ink-50/50 px-4">{summary}</dl>
        {warning}
        {!gate.ok && <Notice tone="warn">{gate.reason}</Notice>}
        <TxProgress state={flow.state} chainId={chainId} />
      </div>
    </Modal>
  )
}
