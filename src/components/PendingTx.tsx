import { useState } from 'react'
import { useConnection } from 'wagmi'
import { useApp } from '../lib/app'
import { removePending, usePendingTxs, type PendingTx } from '../lib/pendingTx'
import { Button, Notice, TxLink } from './ui'

type Check = { state: 'checking' } | { state: 'pending' } | { state: 'missing' } | { state: 'error'; message: string }

/**
 * Lists transactions this browser sent from the connected wallet whose result is still unknown, and
 * resolves them by looking up the same hash. New FlowLedger transactions from this wallet stay
 * blocked until each one is confirmed, reverted, or dismissed by the user after checking.
 */
export function PendingTxPanel({ compact = false }: { compact?: boolean }) {
  const { publicClient, expectedChain, refresh } = useApp()
  const { address } = useConnection()
  const pending = usePendingTxs(expectedChain?.id, address)
  const [checks, setChecks] = useState<Record<string, Check>>({})
  if (!pending.length) return null

  const check = async (tx: PendingTx) => {
    if (!publicClient) return
    setChecks((c) => ({ ...c, [tx.hash]: { state: 'checking' } }))
    try {
      const receipt = await publicClient.getTransactionReceipt({ hash: tx.hash }).catch(() => null)
      if (receipt) {
        removePending(tx.hash)
        await refresh()
        return
      }
      const seen = await publicClient.getTransaction({ hash: tx.hash }).catch(() => null)
      setChecks((c) => ({ ...c, [tx.hash]: seen ? { state: 'pending' } : { state: 'missing' } }))
    } catch (e) {
      setChecks((c) => ({ ...c, [tx.hash]: { state: 'error', message: (e as Error).message } }))
    }
  }

  return (
    <Notice tone="warn" title={pending.length === 1 ? 'A transaction has not confirmed yet' : `${pending.length} transactions have not confirmed yet`}>
      {!compact && <p className="mb-2">FlowLedger blocks new transactions from this wallet until these are resolved, so nothing is paid twice.</p>}
      <ul className="space-y-2">
        {pending.map((tx) => {
          const c = checks[tx.hash]
          return (
            <li key={tx.hash} className="rounded-md border border-amber-200 bg-white/60 px-3 py-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-sm font-medium text-ink-800">{tx.label}</div>
                  <div className="text-xs text-ink-500">{tx.action} · sent {new Date(tx.createdAt).toLocaleString()}</div>
                </div>
                <div className="flex items-center gap-2">
                  <TxLink hash={tx.hash} chainId={tx.chainId} />
                  <Button size="sm" onClick={() => check(tx)} loading={c?.state === 'checking'}>Check status</Button>
                </div>
              </div>
              {c?.state === 'pending' && <p className="mt-1 text-xs text-ink-600">Still waiting to be included. Check again shortly.</p>}
              {c?.state === 'error' && <p className="mt-1 text-xs text-rose-700">Could not reach the RPC: {c.message}</p>}
              {c?.state === 'missing' && (
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-ink-600">
                  <span>The network does not know this hash: it was probably dropped or replaced in your wallet. Confirm in the explorer and your wallet’s activity before dismissing.</span>
                  <Button size="sm" variant="ghost" onClick={() => removePending(tx.hash)}>Dismiss, it did not go through</Button>
                </div>
              )}
            </li>
          )
        })}
      </ul>
    </Notice>
  )
}
