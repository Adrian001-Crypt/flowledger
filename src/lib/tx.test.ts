/* eslint-disable react-hooks/rules-of-hooks -- the harness calls the real hook outside React on purpose */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { WaitForTransactionReceiptTimeoutError, type Abi, type Hash, type PublicClient } from 'viem'

// Minimal hook harness: React state lives in arrays indexed by call order, so the real hook code runs
// unchanged. Clearing the arrays simulates a remount (dialog reopened, page reloaded).
const h = vi.hoisted(() => ({ states: [] as unknown[], refs: [] as { current: unknown }[], si: 0, ri: 0 }))
vi.mock('react', () => ({
  useState: (init: unknown) => {
    const k = h.si++
    if (!(k in h.states)) h.states[k] = typeof init === 'function' ? (init as () => unknown)() : init
    return [h.states[k], (v: unknown) => (h.states[k] = typeof v === 'function' ? (v as (p: unknown) => unknown)(h.states[k]) : v)]
  },
  useRef: (init: unknown) => {
    const k = h.ri++
    if (!(k in h.refs)) h.refs[k] = { current: init }
    return h.refs[k]
  },
  useCallback: (fn: unknown) => fn,
  useSyncExternalStore: () => [],
}))

const ACCOUNT = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8'
const wallet = vi.hoisted(() => ({ writeContract: vi.fn() }))
vi.mock('wagmi/actions', () => ({ getWalletClient: async () => ({ account: { address: ACCOUNT }, writeContract: wallet.writeContract }) }))
vi.mock('./wagmi', () => ({ wagmiConfig: {} }))

const { useTxFlow } = await import('./tx')
const { readPending } = await import('./pendingTx')

const H1 = `0x${'1'.repeat(64)}` as Hash
const H2 = `0x${'2'.repeat(64)}` as Hash
const H3 = `0x${'3'.repeat(64)}` as Hash
const step = (label: string) => ({ label, call: { address: ACCOUNT as `0x${string}`, abi: [] as Abi, functionName: 'split', args: [] } })
const timeout = () => new WaitForTransactionReceiptTimeoutError({ hash: H1 })

let client: { simulateContract: ReturnType<typeof vi.fn>; waitForTransactionReceipt: ReturnType<typeof vi.fn> }
function render() {
  h.si = 0
  h.ri = 0
  return useTxFlow(client as unknown as PublicClient, 31337, 'Split 100 USDC')
}
function remount() {
  h.states = []
  h.refs = []
}
const state = () => render().state

beforeEach(() => {
  remount()
  const mem = new Map<string, string>()
  vi.stubGlobal('localStorage', { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) })
  wallet.writeContract.mockReset()
  client = { simulateContract: vi.fn(async () => ({ request: {} })), waitForTransactionReceipt: vi.fn() }
})

describe('useTxFlow with an unconfirmed transaction', () => {
  it('marks a timed-out broadcast as unconfirmed and records its hash', async () => {
    wallet.writeContract.mockResolvedValueOnce(H1)
    client.waitForTransactionReceipt.mockRejectedValueOnce(timeout())
    await render().run([step('Split')])
    expect(state().phase).toBe('unconfirmed')
    expect(state().steps[0]).toMatchObject({ state: 'unconfirmed', hash: H1 })
    expect(readPending().map((t) => t.hash)).toEqual([H1])
  })

  it('never sends again while it is unresolved, including after a remount', async () => {
    wallet.writeContract.mockResolvedValueOnce(H1).mockResolvedValue(H2)
    client.waitForTransactionReceipt.mockRejectedValueOnce(timeout())
    await render().run([step('Split')])
    await render().run([step('Split')], undefined, render().resumeIndex)
    remount()
    await render().run([step('Split')])
    expect(wallet.writeContract).toHaveBeenCalledTimes(1)
    expect(state().phase).toBe('error')
    expect(state().error?.message).toMatch(/still unconfirmed/)
  })

  it('"check again" looks up the original hash, then continues with the remaining steps', async () => {
    wallet.writeContract.mockResolvedValueOnce(H1).mockResolvedValueOnce(H3)
    client.waitForTransactionReceipt.mockRejectedValueOnce(timeout()).mockResolvedValue({ status: 'success' })
    const onSuccess = vi.fn()
    await render().run([step('Approve'), step('Deposit')], onSuccess)
    await render().checkAgain()
    expect(client.waitForTransactionReceipt.mock.calls.map((c) => c[0].hash)).toEqual([H1, H1, H3])
    expect(wallet.writeContract).toHaveBeenCalledTimes(2)
    expect(state().phase).toBe('success')
    expect(onSuccess).toHaveBeenCalledWith([H1, H3])
    expect(readPending()).toEqual([])
  })

  it('stays unconfirmed when the second look-up also times out', async () => {
    wallet.writeContract.mockResolvedValueOnce(H1)
    client.waitForTransactionReceipt.mockRejectedValue(timeout())
    await render().run([step('Split')])
    await render().checkAgain()
    expect(state().phase).toBe('unconfirmed')
    expect(wallet.writeContract).toHaveBeenCalledTimes(1)
  })

  it('treats an RPC failure after broadcast as unknown, not as a failure', async () => {
    wallet.writeContract.mockResolvedValueOnce(H1)
    client.waitForTransactionReceipt.mockRejectedValueOnce(new Error('HTTP request failed'))
    await render().run([step('Split')])
    expect(state().phase).toBe('unconfirmed')
  })

  it('clears a reverted transaction so the user may retry deliberately', async () => {
    wallet.writeContract.mockResolvedValueOnce(H1).mockResolvedValueOnce(H2)
    client.waitForTransactionReceipt.mockResolvedValueOnce({ status: 'reverted' }).mockResolvedValueOnce({ status: 'success' })
    await render().run([step('Split')])
    expect(state().phase).toBe('error')
    expect(readPending()).toEqual([])
    await render().run([step('Split')], undefined, render().resumeIndex)
    expect(state().phase).toBe('success')
    expect(wallet.writeContract).toHaveBeenCalledTimes(2)
  })
})
