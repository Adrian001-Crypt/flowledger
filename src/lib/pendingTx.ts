import { useSyncExternalStore } from 'react'
import { TransactionNotFoundError, TransactionReceiptNotFoundError, type Address, type Hash, type PublicClient } from 'viem'

/**
 * Transactions this browser may have sent whose outcome is not known yet. An entry is written just
 * before the wallet is asked to sign (no hash yet: a broadcast may be in progress), gets its hash
 * when the wallet returns one, and stays until a receipt is seen or the user explicitly dismisses it.
 * While one exists for an account and chain, new FlowLedger transactions from that account are
 * blocked, so a slow confirmation, a reload, a crash mid-signature or a second tab can never turn into
 * a duplicate payment. Other devices and other browsers are not covered.
 *
 * Each entry is its own localStorage key (no read-modify-write races between tabs). If a write fails,
 * the entry is kept in memory for this page and `storageFailed` is set, so the page still blocks.
 */
export interface PendingTx {
  id: string
  /** Missing while the wallet is being asked to sign, or when it failed without returning a hash. */
  hash?: Hash
  chainId: number
  account: Address
  to: Address
  functionName: string
  label: string
  /** Title of the action it belongs to, e.g. "Fund escrow · Helio Brand System". */
  action: string
  createdAt: number
  /** The wallet replaced `hash` with this different transaction, which was mined. Only the user can resolve it. */
  replacedBy?: Hash
  /** The stored record could not be read; it blocks every account until dismissed. */
  unreadable?: true
}

const PREFIX = 'flowledger.pendingTx.'
const LEGACY_KEY = 'flowledger.pendingTxs'
/** Stands for a legacy array that could not be migrated; dismissing it also drops the legacy key. */
const LEGACY_ID = 'legacy'
const PROBE_KEY = 'flowledger.storageProbe'
const EVENT = 'flowledger:pending-txs'

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

/** Entries whose localStorage write failed: kept for the life of this page. */
const unsaved = new Map<string, PendingTx>()
let storageFailed = false

function notify() {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(EVENT))
}

/** True when this browser lets FlowLedger save and read back pending transactions. */
export function storageWorks(s: Storage | null = storage()): boolean {
  if (!s) return false
  try {
    s.setItem(PROBE_KEY, '1')
    const ok = s.getItem(PROBE_KEY) === '1'
    s.removeItem(PROBE_KEY)
    return ok
  } catch {
    return false
  }
}

export function pendingStorageFailed() {
  return storageFailed
}

const isHash = (v: unknown): v is Hash => typeof v === 'string' && /^0x[0-9a-fA-F]{64}$/.test(v)

function isPendingTx(v: unknown): v is PendingTx {
  const o = v as Record<string, unknown>
  return (
    !!o &&
    typeof o.id === 'string' &&
    (o.hash === undefined || isHash(o.hash)) &&
    (o.replacedBy === undefined || isHash(o.replacedBy)) &&
    typeof o.chainId === 'number' &&
    typeof o.account === 'string' &&
    typeof o.label === 'string' &&
    typeof o.createdAt === 'number'
  )
}

function unreadableEntry(id: string): PendingTx {
  return { id, chainId: 0, account: '0x0000000000000000000000000000000000000000', to: '0x0000000000000000000000000000000000000000', functionName: '', label: 'Unreadable pending-transaction record', action: 'Check your wallet activity before dismissing', createdAt: 0, unreadable: true }
}

/**
 * Earlier versions kept one array under a single key; split it into per-entry keys once. Anything that
 * cannot be interpreted becomes an unreadable (blocking) entry, and the legacy key is only removed
 * after every new key was written.
 */
function migrateLegacy(s: Storage) {
  const raw = s.getItem(LEGACY_KEY)
  if (raw === null) return
  let list: unknown
  try {
    list = JSON.parse(raw)
  } catch {
    list = undefined
  }
  const writes: [string, string][] = []
  if (!Array.isArray(list)) writes.push([LEGACY_ID, '{'])
  else
    list.forEach((t: unknown, i) => {
      const hash = (t as { hash?: unknown } | null)?.hash
      if (isHash(hash)) writes.push([hash.toLowerCase(), JSON.stringify({ ...(t as object), id: hash.toLowerCase() })])
      else writes.push([`${LEGACY_ID}-${i}`, '{'])
    })
  for (const [id, v] of writes) s.setItem(PREFIX + id, v)
  s.removeItem(LEGACY_KEY)
}

export function readPending(s: Storage | null = storage()): PendingTx[] {
  const out = new Map<string, PendingTx>(unsaved)
  if (s) {
    try {
      migrateLegacy(s)
    } catch {
      storageFailed = true
    }
    try {
      if (s.getItem(LEGACY_KEY) !== null) out.set(LEGACY_ID, unreadableEntry(LEGACY_ID)) // migration failed: still block
      for (let i = 0; i < s.length; i++) {
        const k = s.key(i)
        if (!k?.startsWith(PREFIX)) continue
        const id = k.slice(PREFIX.length)
        if (unsaved.has(id)) continue // the in-memory copy is newer (its storage write failed)
        let v: unknown
        try {
          v = JSON.parse(s.getItem(k) ?? '')
        } catch {
          v = null
        }
        out.set(id, isPendingTx(v) && v.id === id ? v : unreadableEntry(id))
      }
    } catch {
      storageFailed = true
    }
  }
  return [...out.values()].sort((a, b) => a.createdAt - b.createdAt)
}

/** Insert or replace an entry. Returns false when it could only be kept in memory. */
export function savePending(tx: PendingTx, s: Storage | null = storage()): boolean {
  let saved = false
  try {
    if (s) {
      s.setItem(PREFIX + tx.id, JSON.stringify(tx))
      saved = true
    }
  } catch {
    /* quota exceeded or storage blocked */
  }
  if (saved) unsaved.delete(tx.id)
  else {
    unsaved.set(tx.id, tx)
    storageFailed = true
  }
  notify()
  return saved
}

export function removePending(id: string, s: Storage | null = storage()) {
  unsaved.delete(id)
  try {
    s?.removeItem(PREFIX + id)
    if (id === LEGACY_ID) s?.removeItem(LEGACY_KEY)
  } catch {
    storageFailed = true
  }
  notify()
}

export function pendingFor(list: PendingTx[], chainId: number | undefined, account: Address | undefined): PendingTx[] {
  if (!chainId || !account) return []
  return list.filter((t) => t.unreadable || (t.chainId === chainId && t.account.toLowerCase() === account.toLowerCase()))
}

export function newPendingId() {
  const b = new Uint8Array(8)
  crypto.getRandomValues(b)
  return `${Date.now().toString(36)}-${[...b].map((x) => x.toString(16).padStart(2, '0')).join('')}`
}

// ---- cross-tab mutual exclusion

const lockName = (chainId: number, account: Address) => `flowledger.send.${chainId}.${account.toLowerCase()}`

export class SendBusyError extends Error {
  constructor(message = 'Another FlowLedger window is already sending a transaction from this wallet. Finish or close it first.') {
    super(message)
  }
}

/**
 * Runs `fn` while holding an exclusive, cross-tab lock for this wallet on this chain (Web Locks API).
 * A second flow, in this tab or any other, is refused instead of queued, so two wallet prompts for
 * the same account can never be open at once. Browsers without Web Locks (or pages not served over
 * HTTPS / localhost) cannot coordinate tabs, so sending is refused there.
 */
export async function withSendLock<T>(chainId: number, account: Address, fn: () => Promise<T>): Promise<T> {
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks
  if (!locks) throw new SendBusyError('This browser cannot coordinate transactions between tabs (it needs a recent browser and an HTTPS or localhost address), so FlowLedger will not send from here.')
  return locks.request(lockName(chainId, account), { ifAvailable: true }, async (lock) => {
    if (!lock) throw new SendBusyError()
    return fn()
  }) as Promise<T>
}

// ---- React binding

let cache: { sig: string; list: PendingTx[] } = { sig: '', list: [] }
function snapshot(): PendingTx[] {
  const list = readPending()
  const sig = JSON.stringify(list)
  if (sig !== cache.sig) cache = { sig, list }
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

/** Whether some FlowLedger window currently holds the send lock for this wallet (i.e. is mid-flow). */
export async function sendLockHeld(chainId: number, account: Address): Promise<boolean> {
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks
  if (!locks) return false
  const { held = [] } = await locks.query()
  return held.some((l) => l.name === lockName(chainId, account))
}

// ---- status look-up

export type Check =
  | { state: 'checking' }
  | { state: 'confirmed' }
  | { state: 'pending' }
  /** Both look-ups answered "not found" (not an error). Still not proof it was never sent. */
  | { state: 'not-found' }
  /** The RPC failed: nothing is known, so nothing may be dismissed on the strength of it. */
  | { state: 'error'; message: string }

const notFound = (e: unknown) => e instanceof TransactionReceiptNotFoundError || e instanceof TransactionNotFoundError

/** Looks a hash up. Only explicit "not found" answers count as not found; any other failure is an error. */
export async function checkPendingTx(client: PublicClient, tx: PendingTx): Promise<Check> {
  if (!tx.hash) return { state: 'not-found' }
  try {
    await client.getTransactionReceipt({ hash: tx.hash })
    return { state: 'confirmed' }
  } catch (e) {
    if (!notFound(e)) return { state: 'error', message: (e as Error).message.split('\n')[0] }
  }
  try {
    await client.getTransaction({ hash: tx.hash })
    return { state: 'pending' }
  } catch (e) {
    return notFound(e) ? { state: 'not-found' } : { state: 'error', message: (e as Error).message.split('\n')[0] }
  }
}
