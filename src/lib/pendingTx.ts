import { useSyncExternalStore } from 'react'
import type { Address, Hash } from 'viem'

/**
 * Transactions this browser broadcast whose outcome is not known yet. They are kept in localStorage
 * (shared by every tab of this origin) from the moment the wallet returns a hash until a receipt is
 * seen or the user explicitly dismisses them. While one exists for an account and chain, new
 * FlowLedger transactions from that account are blocked, so a slow confirmation, a reload or a second
 * tab can never turn into a duplicate payment. Other devices are not covered.
 */
export interface PendingTx {
  hash: Hash
  chainId: number
  account: Address
  to: Address
  functionName: string
  label: string
  /** Title of the action it belongs to, e.g. "Fund escrow · Helio Brand System". */
  action: string
  createdAt: number
}

const KEY = 'flowledger.pendingTxs'
const EVENT = 'flowledger:pending-txs'

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem'>

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

function isPendingTx(v: unknown): v is PendingTx {
  const o = v as Record<string, unknown>
  return !!o && typeof o.hash === 'string' && /^0x[0-9a-fA-F]{64}$/.test(o.hash) && typeof o.chainId === 'number' && typeof o.account === 'string' && typeof o.label === 'string'
}

export function readPending(s: Storage | null = storage()): PendingTx[] {
  if (!s) return []
  try {
    const v = JSON.parse(s.getItem(KEY) ?? '[]')
    return Array.isArray(v) ? v.filter(isPendingTx) : []
  } catch {
    return []
  }
}

function write(list: PendingTx[], s: Storage | null = storage()) {
  if (!s) return
  try {
    s.setItem(KEY, JSON.stringify(list))
  } catch {
    /* storage full or blocked: the in-memory flow still refuses to resend */
  }
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(EVENT))
}

export function addPending(tx: PendingTx, s: Storage | null = storage()) {
  write([...readPending(s).filter((t) => t.hash.toLowerCase() !== tx.hash.toLowerCase()), tx], s)
}

export function removePending(hash: Hash, s: Storage | null = storage()) {
  write(readPending(s).filter((t) => t.hash.toLowerCase() !== hash.toLowerCase()), s)
}

export function pendingFor(list: PendingTx[], chainId: number | undefined, account: Address | undefined): PendingTx[] {
  if (!chainId || !account) return []
  return list.filter((t) => t.chainId === chainId && t.account.toLowerCase() === account.toLowerCase())
}

let cache: { raw: string | null; list: PendingTx[] } = { raw: null, list: [] }
function snapshot(): PendingTx[] {
  let raw: string | null
  try {
    raw = storage()?.getItem(KEY) ?? null
  } catch {
    raw = null
  }
  if (raw !== cache.raw) cache = { raw, list: readPending() }
  return cache.list
}

function subscribe(cb: () => void) {
  window.addEventListener(EVENT, cb)
  window.addEventListener('storage', cb) // other tabs
  return () => {
    window.removeEventListener(EVENT, cb)
    window.removeEventListener('storage', cb)
  }
}

/** Unresolved transactions for this account on this chain, live across tabs. */
export function usePendingTxs(chainId: number | undefined, account: Address | undefined): PendingTx[] {
  const all = useSyncExternalStore(subscribe, snapshot, () => [])
  return pendingFor(all, chainId, account)
}
