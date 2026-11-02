import { describe, expect, it } from 'vitest'
import { TransactionNotFoundError, TransactionReceiptNotFoundError, type Hash, type PublicClient } from 'viem'
import { checkPendingTx, pendingFor, readPending, removePending, type PendingTx } from './pendingTx'

const hash = `0x${'ab'.repeat(32)}` as Hash
const tx: PendingTx = { id: 'x', hash, chainId: 31337, account: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', to: '0x0000000000000000000000000000000000000001', functionName: 'split', label: 'Split', action: 'New split', createdAt: 1 }
const client = (receipt: () => unknown, transaction: () => unknown) =>
  ({ getTransactionReceipt: async () => receipt(), getTransaction: async () => transaction() }) as unknown as PublicClient
const fail = (e: Error) => () => {
  throw e
}

describe('checkPendingTx', () => {
  it('only reports "not found" when both look-ups explicitly say so', async () => {
    const r = await checkPendingTx(client(fail(new TransactionReceiptNotFoundError({ hash })), fail(new TransactionNotFoundError({ hash }))), tx)
    expect(r.state).toBe('not-found')
  })
  it('treats a failing receipt RPC as unknown, never as not found', async () => {
    const r = await checkPendingTx(client(fail(new Error('fetch failed')), fail(new TransactionNotFoundError({ hash }))), tx)
    expect(r.state).toBe('error')
  })
  it('treats a failing transaction RPC (e.g. 429) as unknown', async () => {
    const r = await checkPendingTx(client(fail(new TransactionReceiptNotFoundError({ hash })), fail(new Error('HTTP 429'))), tx)
    expect(r.state).toBe('error')
  })
  it('distinguishes confirmed and still-pending', async () => {
    expect((await checkPendingTx(client(() => ({ status: 'success' }), () => null), tx)).state).toBe('confirmed')
    expect((await checkPendingTx(client(fail(new TransactionReceiptNotFoundError({ hash })), () => ({ hash })), tx)).state).toBe('pending')
  })
})

describe('pending store', () => {
  const mem = (failWrites = false) => {
    const m = new Map<string, string>()
    const setItem = (k: string, v: string) => {
      if (failWrites) throw new DOMException('quota', 'QuotaExceededError')
      m.set(k, v)
    }
    return { m, s: { get length() { return m.size }, key: (i: number) => [...m.keys()][i] ?? null, getItem: (k: string) => m.get(k) ?? null, setItem, removeItem: (k: string) => void m.delete(k) } }
  }
  const other = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC'
  it('migrates the old single-array format into per-entry records', () => {
    const { m, s } = mem()
    m.set('flowledger.pendingTxs', JSON.stringify([{ ...tx, id: undefined }]))
    const list = readPending(s)
    expect(list.map((t) => t.hash)).toEqual([hash])
    expect(m.has('flowledger.pendingTxs')).toBe(false)
  })
  it('a damaged record blocks every account until dismissed', () => {
    const { m, s } = mem()
    m.set('flowledger.pendingTx.zzz', '{')
    const list = readPending(s)
    expect(pendingFor(list, 5042, '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC')).toHaveLength(1)
  })
  it('turns a legacy value that is valid JSON but not a list into a blocking record', () => {
    const { m, s } = mem()
    m.set('flowledger.pendingTxs', JSON.stringify({ damaged: true }))
    const list = readPending(s)
    expect(list).toHaveLength(1)
    expect(list[0].unreadable).toBe(true)
    expect(pendingFor(list, 5042, other)).toHaveLength(1)
    removePending(list[0].id, s)
    expect(readPending(s)).toEqual([])
    expect(m.has('flowledger.pendingTxs')).toBe(false)
  })
  it('keeps legacy items it cannot interpret as blocking records, next to the ones it can', () => {
    const { m, s } = mem()
    m.set('flowledger.pendingTxs', JSON.stringify([{ ...tx, id: undefined }, { label: 'no hash' }, null]))
    const list = readPending(s)
    expect(list.filter((t) => t.unreadable)).toHaveLength(2)
    expect(list.filter((t) => t.hash === hash)).toHaveLength(1)
  })
  it('keeps the legacy key, and still blocks, when the migrated records cannot be written', () => {
    const { m, s } = mem(true)
    m.set('flowledger.pendingTxs', JSON.stringify([{ ...tx, id: undefined }]))
    const list = readPending(s)
    expect(m.has('flowledger.pendingTxs')).toBe(true)
    expect(pendingFor(list, 5042, other)).toHaveLength(1)
  })
})
