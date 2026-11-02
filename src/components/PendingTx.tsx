import { useEffect, useState } from 'react'
import { useConnection } from 'wagmi'
import { useApp } from '../lib/app'
import { checkPendingTx, pendingStorageFailed, removePending, sendLockHeld, usePendingTxs, type Check, type PendingTx } from '../lib/pendingTx'
import { Button, Notice, TxLink } from './ui'

/**
 * Lists transactions this browser may have sent from the connected wallet whose result is still
 * unknown, and resolves them by looking up the same hash. New FlowLedger transactions from this
 * wallet stay blocked until each one is confirmed, reverted, or explicitly dismissed by the user.
 */
export function PendingTxPanel({ compact = false }: { compact?: boolean }) {
  const { publicClient, expectedChain, refresh } = useApp()
  const { address } = useConnection()
  const pending = usePendingTxs(expectedChain?.id, address)
  const [checks, setChecks] = useState<Record<string, Check>>({})
  // A record without a hash may belong to a flow that is waiting for a signature in another window.
  const [locked, setLocked] = useState<boolean | null>(null) // null until the first look-up
  useEffect(() => {
    if (!expectedChain || !address || !pending.length) return
    let live = true
    const poll = () => void sendLockHeld(expectedChain.id, address).then((v) => live && setLocked(v))
    poll()
    const t = setInterval(poll, 2_000)
    return () => {
      live = false
      clearInterval(t)
    }
  }, [expectedChain, address, pending.length])
  if (!pending.length) return null

  const check = async (tx: PendingTx) => {
    if (!publicClient) return
    setChecks((c) => ({ ...c, [tx.id]: { state: 'checking' } }))
    const result = await checkPendingTx(publicClient, tx)
    setChecks((c) => ({ ...c, [tx.id]: result }))
    if (result.state === 'confirmed') {
      removePending(tx.id)
      await refresh()
    }
  }

  return (
    <Notice tone="warn" title={pending.length === 1 ? 'A transaction has not confirmed yet' : `${pending.length} transactions have not confirmed yet`}>
      {!compact && <p className="mb-2">FlowLedger blocks new transactions from this wallet until these are resolved, so nothing is paid twice.</p>}
      {pendingStorageFailed() && <p className="mb-2 font-medium">Browser storage is not saving these records. Do not reload or close this page until they are resolved.</p>}
      <ul className="space-y-2">
        {pending.map((tx) => {
          const c = checks[tx.id]
          const signingElsewhere = !tx.hash && !tx.unreadable && locked !== false
          return (
            <li key={tx.id} className="rounded-md border border-amber-200 bg-white/60 px-3 py-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-sm font-medium text-ink-800">{tx.label}</div>
                  <div className="text-xs text-ink-500">{tx.action}{tx.createdAt ? ` · started ${new Date(tx.createdAt).toLocaleString()}` : ''}</div>
                </div>
                {tx.replacedBy ? (
                  <div className="flex items-center gap-2 text-xs text-ink-500">
                    Replacement <TxLink hash={tx.replacedBy} chainId={tx.chainId} />
                  </div>
                ) : tx.hash && (
                  <div className="flex items-center gap-2">
                    <TxLink hash={tx.hash} chainId={tx.chainId} />
                    <Button size="sm" onClick={() => check(tx)} loading={c?.state === 'checking'}>Check status</Button>
                  </div>
                )}
              </div>
              {signingElsewhere && locked && <p className="mt-1 text-xs text-ink-600">Waiting for a wallet signature in a FlowLedger window. Finish or reject it there.</p>}
              {c?.state === 'pending' && <p className="mt-1 text-xs text-ink-600">The network has it and it is still waiting to be included. Check again shortly.</p>}
              {c?.state === 'error' && <p className="mt-1 text-xs text-rose-700">Could not check right now ({c.message}). It is still treated as pending; try again when the connection is back.</p>}
              {tx.replacedBy && (
                <div className="mt-1 space-y-1 text-xs text-ink-600">
                  <p>
                    Your wallet replaced this transaction with a different one, and the replacement was mined. FlowLedger cannot tell
                    whether it made the same payment. Open the replacement in the explorer and compare it with this step before sending
                    anything again. Stopping the block does not mark the step as done.
                  </p>
                  <Button size="sm" variant="ghost" onClick={() => removePending(tx.id)}>Stop blocking: I reviewed the replacement</Button>
                </div>
              )}
              {!tx.replacedBy && (tx.unreadable || (!tx.hash && !signingElsewhere) || c?.state === 'not-found') && (
                <div className="mt-1 space-y-1 text-xs text-ink-600">
                  <p>
                    {tx.unreadable
                      ? 'This saved record is damaged, so FlowLedger cannot tell which transaction it was.'
                      : !tx.hash
                        ? 'No transaction hash was recorded: the page closed, the connection dropped, or the wallet returned an error while sending.'
                        : 'The node answered that it has no record of this hash. That does not prove it was never sent or that it will not confirm.'}{' '}
                    Check your wallet’s activity and the explorer first. Stopping the block only lets FlowLedger send again; it does not cancel anything.
                  </p>
                  <Button size="sm" variant="ghost" onClick={() => removePending(tx.id)}>Stop blocking: I checked, it was not sent</Button>
                </div>
              )}
            </li>
          )
        })}
      </ul>
    </Notice>
  )
}
