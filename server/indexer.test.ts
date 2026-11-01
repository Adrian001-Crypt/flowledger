import { describe, expect, it } from 'vitest'
import type { PublicClient } from 'viem'
import type { ReadyDeployment } from '../src/shared/deployments'
import { openDb } from './db'
import { Indexer } from './indexer'

const dep = {
  network: 'local',
  status: 'deployed',
  chainId: 31337,
  usdc: '0x5fbdb2315678afecb367f032d93f642f64180aa3',
  contracts: {
    FlowEscrow: '0xe7f1725e7734ce288f8367e1bb143e90bb3f0512',
    FlowSplitter: '0x9fe46736679d2d9a65f0992f2272de9f3c7fa6e0',
    FlowSchedule: '0xcf7ed3acca5a467e9e704c703e8d87f634fb0fc9',
  },
  deployBlock: 1,
} as unknown as ReadyDeployment

const blockHash = (n: bigint | number) => `0x${BigInt(n).toString(16).padStart(64, '0')}`

describe('indexer reset during an in-flight sync', () => {
  it('discards the stale work instead of skipping history', async () => {
    const db = openDb(':memory:')
    const ix = new Indexer(db, { key: 'local', rpcUrl: 'http://unused', confirmations: 0, chunk: 100, intervalMs: 1_000 }, dep, () => [])
    // Already indexed blocks 1–9, with one event at block 2.
    db.prepare('UPDATE sync_state SET cursor = 9, cursor_hash = ? WHERE chain_id = 31337').run(blockHash(9))
    db.prepare("INSERT INTO events (chain_id, tx_hash, log_index, block_number, block_hash, timestamp, contract, name, args) VALUES (31337, '0xaa', 0, 2, ?, 0, 'escrow', 'ProjectCreated', '{}')").run(blockHash(2))

    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const ranges: [bigint, bigint][] = []
    ix.client = {
      getBlockNumber: async () => 19n,
      getBlock: async ({ blockNumber }: { blockNumber: bigint }) => ({ hash: blockHash(blockNumber), timestamp: 0n }),
      getLogs: async ({ fromBlock, toBlock }: { fromBlock: bigint; toBlock: bigint }) => {
        ranges.push([fromBlock, toBlock])
        if (ranges.length === 1) await gate // the first request is still waiting when the reset happens
        return []
      },
    } as unknown as PublicClient

    const tick = ix.tick()
    await new Promise((r) => setTimeout(r, 0))
    ix.reset('operator resync')
    release()
    await tick

    // The old request (blocks 10–19) must not move the fresh cursor past the history it never saw.
    expect(ix.state().cursor).toBe(dep.deployBlock - 1)
    ranges.length = 0
    await ix.tick()
    expect(ranges[0][0]).toBe(1n)
    expect(ix.state().cursor).toBe(19)
  })
})
