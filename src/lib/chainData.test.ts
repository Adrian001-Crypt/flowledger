import { describe, expect, it, vi } from 'vitest'
import type { PublicClient } from 'viem'
import type { ReadyDeployment } from '../shared/deployments'
import { hashJson } from '../shared/hash'

const good = { kind: 'flowledger.project/v1', name: 'Good project', description: '', milestones: [{ title: 'Kickoff' }] }
const malformed = { kind: 'flowledger.project/v1', name: 'Malformed public project', description: 'No milestones array' }
const badMemo = { kind: 'flowledger.memo/v1', title: 'x', projectId: 'not-a-number' }
const blobs = Object.fromEntries([good, malformed, badMemo].map((b) => [hashJson(b).toLowerCase(), b]))

const indexer = vi.hoisted(() => ({ status: { trackedAddresses: [], cursor: 10, lastError: null as string | null } }))
vi.mock('./api', () => ({
  api: {
    getBlobsAll: async () => ({ blobs, incomplete: false }),
    events: async () => ({ events: [], status: indexer.status }),
  },
}))
const { loadChainDataset } = await import('./chainData')

const A = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8'
const B = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC'
const project = (metadataHash: string) => ({ payer: A, payee: B, status: 1, reviewPeriod: 86_400n, createdAt: 1n, total: 1n, funded: 0n, released: 0n, refunded: 0n, settlementNonce: 0n, metadataHash, milestoneCount: 1 })
const milestone = { amount: 1n, dueDate: 2n, submittedAt: 0n, status: 0, everSubmitted: false, rejections: 0, deliveryHash: `0x${'0'.repeat(64)}` }
const projects = [project(hashJson(malformed)), project(hashJson(good))]

const getLogs = vi.fn(async (_: { fromBlock: bigint; toBlock: bigint }) => [])
const client = {
  getBlock: async () => ({ number: 10n, timestamp: 100n }),
  getLogs,
  readContract: async ({ functionName, args }: { functionName: string; args?: [bigint] }) => {
    if (functionName === 'projectCount') return 2n
    if (functionName === 'paymentCount') return 1n
    if (functionName === 'getProject') return projects[Number(args![0]) - 1]
    if (functionName === 'getMilestones') return [milestone]
    if (functionName === 'getPayment') return { payer: A, payee: B, amount: 1n, releaseAt: 5n, createdAt: 1n, status: 0, memoHash: hashJson(badMemo) }
    throw new Error(functionName)
  },
} as unknown as PublicClient
const dep = { chainId: 31337, usdc: A, contracts: { FlowEscrow: A, FlowSplitter: A, FlowSchedule: A }, deployBlock: 1 } as unknown as ReadyDeployment

describe('loadChainDataset with hostile metadata', () => {
  it('keeps loading when one project references a malformed blob', async () => {
    const { dataset } = await loadChainDataset(client, dep, { useIndexer: true, tracked: [] })
    expect(dataset.projects).toHaveLength(2)
    expect(dataset.projects[0]).toMatchObject({ name: null, metadataVerified: false })
    expect(dataset.projects[0].milestones[0].title).toBe('Milestone 1')
    expect(dataset.projects[1]).toMatchObject({ name: 'Good project', metadataVerified: true })
    expect(dataset.payments[0]).toMatchObject({ title: null, projectId: null })
  })
})

describe('loadChainDataset history source', () => {
  it('reads blocks the indexer has not reached yet from RPC, up to the snapshot head', async () => {
    indexer.status = { trackedAddresses: [], cursor: 7, lastError: null }
    getLogs.mockClear()
    const r = await loadChainDataset(client, dep, { useIndexer: true, tracked: [] })
    expect(r.historySource).toBe('indexer')
    expect(new Set(getLogs.mock.calls.map((c) => `${c[0].fromBlock}-${c[0].toBlock}`))).toEqual(new Set(['8-10']))
    expect(r.dataset.coverage).toMatchObject({ toBlock: 10, indexedThrough: 7, headBlock: 10 })
    expect(r.dataset.coverage.note).toMatch(/through block 7; blocks 8–10 read from RPC/)
  })
  it('reads the tail for the addresses the indexer tracks, not the browser list', async () => {
    const T = '0x90F79bf6EB2c4f870365E785982E1f101E93b906'
    indexer.status = { trackedAddresses: [T] as never[], cursor: 7, lastError: null }
    getLogs.mockClear()
    await loadChainDataset(client, dep, { useIndexer: true, tracked: [A] })
    const tokenCalls = getLogs.mock.calls.map((c) => (c[0] as { args?: { from?: string[]; to?: string[] } }).args).filter(Boolean)
    expect(tokenCalls.flatMap((a) => [...(a!.from ?? []), ...(a!.to ?? [])])).toEqual([T, T])
  })
  it('ignores a failing indexer and reads the full history from RPC', async () => {
    indexer.status = { trackedAddresses: [], cursor: 10, lastError: 'getLogs failed' }
    getLogs.mockClear()
    const r = await loadChainDataset(client, dep, { useIndexer: true, tracked: [] })
    expect(r.historySource).toBe('direct-rpc')
    expect(getLogs.mock.calls[0][0].fromBlock).toBe(1n)
  })
})
