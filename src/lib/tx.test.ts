/* eslint-disable react-hooks/rules-of-hooks -- the harness calls the real hook outside React on purpose */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { BaseError, HttpRequestError, InternalRpcError, ProviderDisconnectedError, UserRejectedRequestError, WaitForTransactionReceiptTimeoutError, type Abi, type Hash, type PublicClient } from 'viem'

// Minimal hook harness: each instance keeps its React state in arrays indexed by call order, so the
// real hook code runs unchanged. Several instances model several dialogs or tabs; clearing an
// instance's arrays simulates a remount (dialog reopened, page reloaded).
type Inst = { states: unknown[]; refs: { current: unknown }[]; si: number; ri: number }
const h = vi.hoisted(() => ({ cur: null as unknown as Inst }))
vi.mock('react', () => ({
  useState: (init: unknown) => {
    const inst = h.cur
    const k = inst.si++
    if (!(k in inst.states)) inst.states[k] = typeof init === 'function' ? (init as () => unknown)() : init
    return [inst.states[k], (v: unknown) => (inst.states[k] = typeof v === 'function' ? (v as (p: unknown) => unknown)(inst.states[k]) : v)]
  },
  useRef: (init: unknown) => {
    const inst = h.cur
    const k = inst.ri++
    if (!(k in inst.refs)) inst.refs[k] = { current: init }
    return inst.refs[k]
  },
  useCallback: (fn: unknown) => fn,
  useSyncExternalStore: () => [],
}))

const A = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8'
const B = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC'
const wallet = vi.hoisted(() => ({ writeContract: vi.fn(), account: '' }))
vi.mock('wagmi/actions', () => ({ getWalletClient: async () => ({ account: { address: wallet.account }, writeContract: wallet.writeContract }) }))
vi.mock('./wagmi', () => ({ wagmiConfig: {} }))

const { useTxFlow, FLOW_CHANGED_MESSAGE, NO_HASH_MESSAGE, REVIEWED_MESSAGE, STORAGE_MESSAGE } = await import('./tx')
const { readPending, removePending } = await import('./pendingTx')

const H1 = `0x${'1'.repeat(64)}` as Hash
const H2 = `0x${'2'.repeat(64)}` as Hash
const H3 = `0x${'3'.repeat(64)}` as Hash
const step = (label: string) => ({ label, call: { address: A as `0x${string}`, abi: [] as Abi, functionName: 'split', args: [] } })
const timeout = () => new WaitForTransactionReceiptTimeoutError({ hash: H1 })

/** localStorage stand-in; `failKeys` makes writes to matching keys throw (quota / blocked storage). */
class MemStorage {
  map = new Map<string, string>()
  failKeys: RegExp | null = null
  get length() {
    return this.map.size
  }
  key(i: number) {
    return [...this.map.keys()][i] ?? null
  }
  getItem(k: string) {
    return this.map.get(k) ?? null
  }
  setItem(k: string, v: string) {
    if (this.failKeys?.test(k)) throw new DOMException('quota', 'QuotaExceededError')
    this.map.set(k, v)
  }
  removeItem(k: string) {
    this.map.delete(k)
  }
}

/** Web Locks stand-in shared by every "tab" in the test: exclusive, ifAvailable semantics. */
function fakeLocks() {
  const held = new Set<string>()
  return {
    request: async (name: string, _opts: unknown, cb: (lock: unknown) => Promise<unknown>) => {
      if (held.has(name)) return cb(null)
      held.add(name)
      try {
        return await cb({ name })
      } finally {
        held.delete(name)
      }
    },
    query: async () => ({ held: [...held].map((name) => ({ name })) }),
  }
}

type MockClient = Record<'simulateContract' | 'waitForTransactionReceipt' | 'estimateFeesPerGas' | 'estimateContractGas' | 'getBalance', ReturnType<typeof vi.fn>>
let client: MockClient
let store: MemStorage
const newInst = (): Inst => ({ states: [], refs: [], si: 0, ri: 0 })
let main: Inst

function render(inst = main, chainId = 31337) {
  h.cur = inst
  inst.si = 0
  inst.ri = 0
  return useTxFlow(client as unknown as PublicClient, chainId, 'Split 100 USDC')
}
function remount(inst = main) {
  inst.states = []
  inst.refs = []
}
const state = (inst = main) => render(inst).state

/** A second page: fresh modules (no shared in-memory records), same storage and locks. */
async function otherPage() {
  vi.resetModules()
  const m = await import('./tx')
  const inst = newInst()
  return () => {
    h.cur = inst
    inst.si = 0
    inst.ri = 0
    return m.useTxFlow(client as unknown as PublicClient, 31337, 'Split 100 USDC')
  }
}

beforeEach(() => {
  for (const t of readPending()) removePending(t.id) // also clears memory-only entries from earlier tests
  main = newInst()
  store = new MemStorage()
  vi.stubGlobal('localStorage', store)
  vi.stubGlobal('navigator', { locks: fakeLocks() })
  wallet.writeContract.mockReset()
  wallet.account = A
  client = {
    simulateContract: vi.fn(async () => ({ request: {} })),
    waitForTransactionReceipt: vi.fn(),
    estimateFeesPerGas: vi.fn(async () => ({ maxFeePerGas: 40_000_000_000n, maxPriorityFeePerGas: 1_000_000_000n })),
    estimateContractGas: vi.fn(async () => 100_000n),
    getBalance: vi.fn(),
  }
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

  it('"check again" only looks up the original hash; remaining steps wait for an explicit Continue', async () => {
    wallet.writeContract.mockResolvedValueOnce(H1).mockResolvedValueOnce(H3)
    client.waitForTransactionReceipt.mockRejectedValueOnce(timeout()).mockResolvedValue({ status: 'success' })
    const onSuccess = vi.fn()
    const steps = [step('Approve'), step('Deposit')]
    await render().run(steps, onSuccess)
    await render().checkAgain()
    expect(state().phase).toBe('resumable')
    expect(wallet.writeContract).toHaveBeenCalledTimes(1)
    await render().run(steps, onSuccess, render().resumeIndex)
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

describe('useTxFlow across tabs and wallets', () => {
  it('lets only one of two concurrent flows (two tabs) reach the wallet', async () => {
    let release!: (h: Hash) => void
    wallet.writeContract.mockImplementationOnce(() => new Promise<Hash>((r) => (release = r)))
    client.waitForTransactionReceipt.mockResolvedValue({ status: 'success' })
    const tab1 = newInst()
    const tab2 = newInst()
    const first = render(tab1).run([step('Split')])
    const second = render(tab2).run([step('Split')])
    await second
    expect(state(tab2).phase).toBe('error')
    expect(state(tab2).error?.message).toMatch(/Another FlowLedger window/)
    await vi.waitFor(() => expect(wallet.writeContract).toHaveBeenCalledTimes(1))
    release(H1)
    await first
    expect(state(tab1).phase).toBe('success')
    expect(wallet.writeContract).toHaveBeenCalledTimes(1)
  })

  it('blocks a second tab while the first is still waiting for a signature (intent recorded before the prompt)', async () => {
    wallet.writeContract.mockImplementationOnce(() => new Promise<Hash>(() => {}))
    const tab1 = newInst()
    void render(tab1).run([step('Split')])
    await vi.waitFor(() => expect(wallet.writeContract).toHaveBeenCalledTimes(1))
    const pending = readPending()
    expect(pending).toHaveLength(1)
    expect(pending[0].hash).toBeUndefined()
  })

  it('"check again" never sends with a different account; Continue refuses after an account switch', async () => {
    wallet.writeContract.mockResolvedValueOnce(H1).mockResolvedValue(H2)
    client.waitForTransactionReceipt.mockRejectedValueOnce(timeout()).mockResolvedValue({ status: 'success' })
    const steps = [step('Approve'), step('Deposit')]
    await render().run(steps)
    wallet.account = B
    await render().checkAgain()
    expect(state().phase).toBe('resumable')
    await render().run(steps, undefined, render().resumeIndex)
    expect(state().phase).toBe('error')
    expect(state().error?.message).toBe(FLOW_CHANGED_MESSAGE)
    expect(wallet.writeContract).toHaveBeenCalledTimes(1)
  })

  it('stops between steps if the wallet switches account mid-flow', async () => {
    wallet.writeContract.mockResolvedValueOnce(H1).mockResolvedValue(H2)
    client.waitForTransactionReceipt.mockImplementation(async () => {
      wallet.account = B
      return { status: 'success' }
    })
    await render().run([step('Approve'), step('Deposit')])
    expect(state().error?.message).toBe(FLOW_CHANGED_MESSAGE)
    expect(wallet.writeContract).toHaveBeenCalledTimes(1)
  })
})

describe('useTxFlow when the wallet or storage misbehaves', () => {
  it('keeps blocking when the connection drops before a hash comes back', async () => {
    wallet.writeContract.mockRejectedValueOnce(new HttpRequestError({ url: 'http://127.0.0.1:8545' })).mockResolvedValue(H2)
    await render().run([step('Split')])
    expect(state().phase).toBe('unconfirmed')
    expect(state().error?.message).toBe(NO_HASH_MESSAGE)
    expect(readPending()).toHaveLength(1)
    remount()
    await render().run([step('Split')])
    expect(wallet.writeContract).toHaveBeenCalledTimes(1)
  })

  it('clears the intent when the user rejects in the wallet', async () => {
    wallet.writeContract.mockRejectedValueOnce(new UserRejectedRequestError(new Error('User rejected the request.')))
    await render().run([step('Split')])
    expect(state().error?.kind).toBe('rejected')
    expect(readPending()).toEqual([])
  })

  it('refuses to start when browser storage does not work', async () => {
    store.failKeys = /./
    await render().run([step('Split')])
    expect(state().error?.message).toBe(STORAGE_MESSAGE)
    expect(wallet.writeContract).not.toHaveBeenCalled()
  })

  it.each([
    ['a disconnected provider', () => new ProviderDisconnectedError(new Error('disconnected'))],
    ['an internal RPC error', () => new InternalRpcError(new Error('internal'))],
    ['an unrecognised plain error', () => new Error('Request denied by provider policy')],
    ['a wrapped unknown error', () => new BaseError('wallet failed', { cause: new Error('socket hang up') })],
  ])('keeps the intent after %s, since it may have been broadcast', async (_, err) => {
    wallet.writeContract.mockRejectedValueOnce(err()).mockResolvedValue(H2)
    await render().run([step('Split')])
    expect(state().phase).toBe('unconfirmed')
    expect(readPending()).toHaveLength(1)
    remount()
    await render().run([step('Split')])
    expect(wallet.writeContract).toHaveBeenCalledTimes(1)
  })

  it('never calls the wallet when the intent itself cannot be saved (storage probe still works)', async () => {
    store.failKeys = /^flowledger\.pendingTx\./
    await render().run([step('Split')])
    expect(state().error?.message).toBe(STORAGE_MESSAGE)
    expect(wallet.writeContract).not.toHaveBeenCalled()
    expect(readPending()).toEqual([])
  })

  it('keeps blocking in this page and in another page when only the hash could not be saved', async () => {
    wallet.writeContract.mockImplementationOnce(async () => {
      store.failKeys = /^flowledger\.pendingTx\./ // storage fills up after the intent was written
      return H1
    })
    client.waitForTransactionReceipt.mockRejectedValueOnce(timeout())
    await render().run([step('Split')])
    expect(state().notice).toMatch(/hash could not be saved/)
    expect(readPending()[0]).toMatchObject({ hash: H1 }) // this page still knows the hash
    remount()
    await render().run([step('Split')])
    const page2 = await otherPage()
    await page2().run([step('Split')])
    expect(page2().state.error?.message).toMatch(/still unconfirmed/)
    expect(wallet.writeContract).toHaveBeenCalledTimes(1)
  })

  it('treats a damaged pending record as blocking', async () => {
    store.map.set('flowledger.pendingTx.broken', '{not json')
    await render().run([step('Split')])
    expect(state().error?.message).toMatch(/still unconfirmed/)
    expect(wallet.writeContract).not.toHaveBeenCalled()
  })

  it('reports a cancelled replacement as "did not happen", not success', async () => {
    wallet.writeContract.mockResolvedValueOnce(H1)
    const onSuccess = vi.fn()
    client.waitForTransactionReceipt.mockImplementationOnce(async ({ onReplaced }) => {
      onReplaced({ reason: 'cancelled', transaction: { hash: H2 } })
      return { status: 'success' }
    })
    await render().run([step('Split')], onSuccess)
    expect(state().phase).toBe('error')
    expect(state().error?.message).toMatch(/cancelled/)
    expect(onSuccess).not.toHaveBeenCalled()
    expect(readPending()).toEqual([])
  })

  const replacedBy = (input = '0xabcdef', reason = 'replaced') =>
    client.waitForTransactionReceipt.mockImplementationOnce(async ({ onReplaced }) => {
      onReplaced({ reason, transaction: { hash: H2, input } })
      return { status: 'success' }
    })

  it('holds a mined replacement with different calldata for review: blocked, no retry, no success', async () => {
    wallet.writeContract.mockResolvedValueOnce(H1).mockResolvedValue(H3)
    const onSuccess = vi.fn()
    replacedBy()
    await render().run([step('Split')], onSuccess)
    expect(state().phase).toBe('review')
    expect(state().error).toBeNull()
    expect(state().replacement).toEqual({ label: 'Split', original: H1, replacement: H2 })
    expect(state().steps[0]).toMatchObject({ state: 'replaced', hash: H2 })
    expect(readPending()[0]).toMatchObject({ hash: H1, replacedBy: H2 })
    expect(onSuccess).not.toHaveBeenCalled()
    // Checking again (repeatedly) cannot settle it, looks nothing up and sends nothing.
    await render().checkAgain()
    await render().checkAgain()
    expect(state().phase).toBe('review')
    expect(readPending()).toHaveLength(1)
    expect(client.waitForTransactionReceipt).toHaveBeenCalledTimes(1)
    remount()
    await render().run([step('Split')])
    expect(wallet.writeContract).toHaveBeenCalledTimes(1)
  })

  it('after the user dismisses the replacement, the flow closes: not done, not failed, and never retried', async () => {
    wallet.writeContract.mockResolvedValueOnce(H1).mockResolvedValue(H3)
    const onSuccess = vi.fn()
    replacedBy()
    await render().run([step('Split'), step('Second step')], onSuccess)
    // Dismissed from the pending panel (this or another tab): only the stored record goes away.
    for (const t of readPending()) removePending(t.id)
    await render().checkAgain()
    expect(state().phase).toBe('reviewed')
    expect(state().error).toBeNull()
    expect(state().steps.map((x) => x.state)).toEqual(['replaced', 'pending'])
    await render().checkAgain()
    expect(state().phase).toBe('reviewed')
    // Even if something tried to resume the old flow, it is refused before reaching the wallet.
    await render().run([step('Split'), step('Second step')], onSuccess, render().resumeIndex)
    await render().run([step('Split'), step('Second step')], onSuccess, 0)
    expect(state().phase).toBe('reviewed')
    expect(state().notice).toBe(REVIEWED_MESSAGE)
    expect(wallet.writeContract).toHaveBeenCalledTimes(1)
    expect(onSuccess).not.toHaveBeenCalled()
  })

  it('a new action after closing starts from a fresh confirmation, and sends only when run', async () => {
    wallet.writeContract.mockResolvedValueOnce(H1).mockResolvedValue(H3)
    replacedBy()
    await render().run([step('Split')])
    for (const t of readPending()) removePending(t.id)
    await render().checkAgain()
    render().reset() // dialog closed
    expect(state().phase).toBe('idle')
    expect(wallet.writeContract).toHaveBeenCalledTimes(1)
    client.waitForTransactionReceipt.mockResolvedValue({ status: 'success' })
    await render().run([step('Split')])
    expect(state().phase).toBe('success')
    expect(wallet.writeContract).toHaveBeenCalledTimes(2)
  })

  it('keeps the original record blocking when the replacement link cannot be saved', async () => {
    wallet.writeContract.mockResolvedValueOnce(H1)
    client.waitForTransactionReceipt.mockImplementationOnce(async ({ onReplaced }) => {
      store.failKeys = /^flowledger\.pendingTx\./
      onReplaced({ reason: 'replaced', transaction: { hash: H2, input: '0xabcdef' } })
      return { status: 'success' }
    })
    await render().run([step('Split')])
    expect(state().phase).toBe('review')
    expect(state().notice).toMatch(/replacement link could not be saved/)
    const page2 = await otherPage()
    await page2().run([step('Split')])
    expect(page2().state.error?.message).toMatch(/still unconfirmed/)
    expect(wallet.writeContract).toHaveBeenCalledTimes(1)
  })

  it('treats a "cancel" that carries calldata like any other replacement', async () => {
    wallet.writeContract.mockResolvedValueOnce(H1)
    replacedBy('0x1234', 'cancelled')
    await render().run([step('Split')])
    expect(state().phase).toBe('review')
    expect(readPending()).toHaveLength(1)
  })

  it('a replacement that reverted changed nothing, so the step failed', async () => {
    wallet.writeContract.mockResolvedValueOnce(H1)
    client.waitForTransactionReceipt.mockImplementationOnce(async ({ onReplaced }) => {
      onReplaced({ reason: 'replaced', transaction: { hash: H2, input: '0xabcdef' } })
      return { status: 'reverted' }
    })
    await render().run([step('Split')])
    expect(state().phase).toBe('error')
    expect(state().error?.message).toMatch(/replacement reverted/)
    expect(readPending()).toEqual([])
  })

  it('accepts a sped-up (repriced) replacement and records the mined hash', async () => {
    wallet.writeContract.mockResolvedValueOnce(H1)
    const onSuccess = vi.fn()
    client.waitForTransactionReceipt.mockImplementationOnce(async ({ onReplaced }) => {
      onReplaced({ reason: 'repriced', transaction: { hash: H2 } })
      return { status: 'success' }
    })
    await render().run([step('Split')], onSuccess)
    expect(state().phase).toBe('success')
    expect(onSuccess).toHaveBeenCalledWith([H2])
  })
})

describe('useTxFlow on Arc (gas paid from the USDC balance)', () => {
  const arc = 5042002
  const spend = { ...step('Split'), spendsUsdc: 10_000_000n } // 10 USDC

  it('does not open the wallet when the transfer plus gas exceeds the balance', async () => {
    client.getBalance.mockResolvedValue(10n * 10n ** 18n) // exactly 10 USDC, nothing left for gas
    await render(main, arc).run([spend])
    expect(wallet.writeContract).not.toHaveBeenCalled()
    expect(render(main, arc).state.error?.message).toMatch(/Not enough USDC for this step including gas/)
  })

  it('sends the same gas limit it checked (estimate + 20%)', async () => {
    client.getBalance.mockResolvedValue(11n * 10n ** 18n)
    wallet.writeContract.mockResolvedValueOnce(H1)
    client.waitForTransactionReceipt.mockResolvedValue({ status: 'success' })
    await render(main, arc).run([spend])
    expect(wallet.writeContract.mock.calls[0][0]).toMatchObject({ gas: 120_000n, maxFeePerGas: 40_000_000_000n })
  })
})
