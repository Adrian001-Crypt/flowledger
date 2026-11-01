import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { createPublicClient, http, type Address, type PublicClient } from 'viem'
import { chainsById } from '../src/shared/chains'
import { isReady, type Deployment, type ReadyDeployment } from '../src/shared/deployments'
import type { ChainEvent } from '../src/shared/domain'
import { decodeChainEvent, erc20TransferAbi } from '../src/shared/events'
import type { DB } from './db'

export interface IndexerConfig {
  key: string // deployments/<key>.json
  rpcUrl: string
  /** Blocks to stay behind head. Arc has deterministic finality (0); anvil is 0. */
  confirmations: number
  chunk: number
  intervalMs: number
}

export interface IndexerStatus {
  chainId: number
  network: string
  deployBlock: number
  cursor: number
  head: number | null
  lagBlocks: number | null
  lastSyncAt: string | null
  lastError: string | null
  trackedAddresses: Address[]
  contracts: Address[]
  syncing: boolean
}

/** Thrown when a reset happened while this sync work was waiting on RPC; its results are dropped. */
class StaleSync extends Error {}

export function loadDeployment(key: string): ReadyDeployment | null {
  const file = resolve(import.meta.dirname, `../deployments/${key}.json`)
  if (!existsSync(file)) return null
  try {
    const d = JSON.parse(readFileSync(file, 'utf8')) as Deployment
    return isReady(d) ? d : null
  } catch {
    return null
  }
}

/**
 * Polling log indexer:
 * - starts at the deploy block, persists a cursor (last fully indexed block + its hash);
 * - inserts with PRIMARY KEY (chain_id, tx_hash, log_index) → idempotent / dedup on retries;
 * - each chunk is written in one transaction together with the cursor (resumable after crashes);
 * - detects a changed block hash at the cursor (chain reset / reorg) and resyncs from the deploy block;
 * - backfills ERC-20 transfers when new tracked addresses appear;
 * - a reset bumps `generation`: work started before it (awaiting RPC) is discarded instead of
 *   writing old results and an old cursor over the fresh state.
 */
export class Indexer {
  client: PublicClient
  deployment: ReadyDeployment
  head: number | null = null
  syncing = false
  /** Incremented by every reset; in-flight sync work from an older generation must not commit. */
  generation = 0
  private timer: NodeJS.Timeout | null = null
  private stopped = false

  constructor(private db: DB, public cfg: IndexerConfig, deployment: ReadyDeployment, private trackedFn: () => Address[]) {
    this.deployment = deployment
    const chain = chainsById[deployment.chainId]
    this.client = createPublicClient({ chain, transport: http(cfg.rpcUrl, { retryCount: 2, timeout: 15_000 }) }) as PublicClient
    this.ensureState()
  }

  get chainId() {
    return this.deployment.chainId
  }

  private deploymentKey() {
    const d = this.deployment
    return `${d.contracts.FlowEscrow}:${d.contracts.FlowSplitter}:${d.contracts.FlowSchedule}:${d.deployBlock}`.toLowerCase()
  }

  private ensureState() {
    const row = this.db.prepare('SELECT deployment_key FROM sync_state WHERE chain_id = ?').get(this.chainId) as { deployment_key: string } | undefined
    if (!row || row.deployment_key !== this.deploymentKey()) this.reset('deployment changed')
  }

  reset(reason: string) {
    this.generation++
    this.db.exec('BEGIN')
    this.db.prepare('DELETE FROM events WHERE chain_id = ?').run(this.chainId)
    this.db.prepare('DELETE FROM sync_state WHERE chain_id = ?').run(this.chainId)
    this.db.prepare('INSERT INTO sync_state (chain_id, deployment_key, cursor, cursor_hash, tracked, last_error) VALUES (?, ?, ?, NULL, ?, ?)').run(this.chainId, this.deploymentKey(), this.deployment.deployBlock - 1, '[]', `reset: ${reason}`)
    this.db.exec('COMMIT')
  }

  state() {
    return this.db.prepare('SELECT cursor, cursor_hash, tracked, last_sync_at, last_error FROM sync_state WHERE chain_id = ?').get(this.chainId) as { cursor: number; cursor_hash: string | null; tracked: string; last_sync_at: string | null; last_error: string | null }
  }

  status(): IndexerStatus {
    const s = this.state()
    return {
      chainId: this.chainId,
      network: this.cfg.key,
      deployBlock: this.deployment.deployBlock,
      cursor: s.cursor,
      head: this.head,
      lagBlocks: this.head === null ? null : Math.max(0, this.head - this.cfg.confirmations - s.cursor),
      lastSyncAt: s.last_sync_at,
      lastError: s.last_error?.startsWith('reset:') ? null : s.last_error,
      trackedAddresses: JSON.parse(s.tracked),
      contracts: [this.deployment.contracts.FlowEscrow, this.deployment.contracts.FlowSplitter, this.deployment.contracts.FlowSchedule],
      syncing: this.syncing,
    }
  }

  events(): ChainEvent[] {
    const rows = this.db.prepare('SELECT * FROM events WHERE chain_id = ? ORDER BY block_number, log_index').all(this.chainId) as Record<string, unknown>[]
    return rows.map((r) => ({
      chainId: Number(r.chain_id),
      contract: r.contract as ChainEvent['contract'],
      name: String(r.name),
      blockNumber: Number(r.block_number),
      blockHash: (r.block_hash as `0x${string}`) ?? null,
      txHash: r.tx_hash as `0x${string}`,
      logIndex: Number(r.log_index),
      timestamp: Number(r.timestamp),
      args: JSON.parse(String(r.args)),
    }))
  }

  start() {
    const loop = async () => {
      if (this.stopped) return
      await this.tick()
      this.timer = setTimeout(loop, this.cfg.intervalMs)
    }
    void loop()
  }

  stop() {
    this.stopped = true
    if (this.timer) clearTimeout(this.timer)
  }

  async tick() {
    if (this.syncing) return
    this.syncing = true
    const gen = this.generation
    try {
      const head = Number(await this.client.getBlockNumber())
      this.head = head
      let s = this.state()
      // Reorg / chain reset detection: the block we last indexed must still have the same hash.
      if (s.cursor_hash && s.cursor >= this.deployment.deployBlock) {
        const blk = s.cursor <= head ? await this.client.getBlock({ blockNumber: BigInt(s.cursor) }).catch(() => null) : null
        if (!blk || blk.hash !== s.cursor_hash) {
          this.reset(`block ${s.cursor} hash changed (reorg or chain reset)`)
          return // the next tick starts cleanly from the deploy block in the new generation
        }
      }
      await this.backfillTracked(gen)
      s = this.state()
      const target = head - this.cfg.confirmations
      const tracked = this.trackedFn()
      let from = s.cursor + 1
      while (from <= target && !this.stopped) {
        const to = Math.min(target, from + this.cfg.chunk - 1)
        await this.indexRange(gen, from, to, tracked, true)
        from = to + 1
      }
      if (gen === this.generation) this.db.prepare('UPDATE sync_state SET last_sync_at = ?, last_error = NULL WHERE chain_id = ?').run(new Date().toISOString(), this.chainId)
    } catch (e) {
      if (e instanceof StaleSync) return
      this.db.prepare('UPDATE sync_state SET last_error = ? WHERE chain_id = ?').run(String((e as Error).message).slice(0, 300), this.chainId)
    } finally {
      this.syncing = false
    }
  }

  /** Fetch + decode logs for [from, to]; write events (and optionally advance the cursor) atomically. */
  private async indexRange(gen: number, from: number, to: number, tracked: Address[], advance: boolean, tokenOnly = false) {
    const d = this.deployment
    const fromBlock = BigInt(from)
    const toBlock = BigInt(to)
    const sources: [ChainEvent['contract'], Address][] = tokenOnly ? [] : [['escrow', d.contracts.FlowEscrow], ['splitter', d.contracts.FlowSplitter], ['schedule', d.contracts.FlowSchedule]]
    const logs: { contract: ChainEvent['contract']; log: Awaited<ReturnType<PublicClient['getLogs']>>[number] }[] = []
    for (const [contract, address] of sources) {
      for (const log of await this.client.getLogs({ address, fromBlock, toBlock })) logs.push({ contract, log })
    }
    if (tracked.length) {
      const ev = erc20TransferAbi[0]
      const [a, b] = await Promise.all([
        this.client.getLogs({ address: d.usdc, event: ev, args: { from: tracked }, fromBlock, toBlock }),
        this.client.getLogs({ address: d.usdc, event: ev, args: { to: tracked }, fromBlock, toBlock }),
      ])
      for (const log of [...a, ...b]) logs.push({ contract: 'token', log })
    }
    const times = new Map<bigint, number>()
    for (const bn of new Set(logs.map((l) => l.log.blockNumber!))) times.set(bn, Number((await this.client.getBlock({ blockNumber: bn })).timestamp))
    const endBlock = advance ? await this.client.getBlock({ blockNumber: toBlock }) : null

    // No await between this check and COMMIT, so a reset cannot interleave with the write.
    if (gen !== this.generation) throw new StaleSync()
    const insert = this.db.prepare('INSERT OR IGNORE INTO events (chain_id, tx_hash, log_index, block_number, block_hash, timestamp, contract, name, args) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    this.db.exec('BEGIN')
    try {
      for (const { contract, log } of logs) {
        const e = decodeChainEvent(d.chainId, contract, log, times.get(log.blockNumber!) ?? 0)
        if (!e) continue
        insert.run(e.chainId, e.txHash!, e.logIndex, e.blockNumber, e.blockHash, e.timestamp, e.contract, e.name, JSON.stringify(e.args))
      }
      if (advance && endBlock) this.db.prepare('UPDATE sync_state SET cursor = ?, cursor_hash = ? WHERE chain_id = ?').run(to, endBlock.hash, this.chainId)
      this.db.exec('COMMIT')
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }

  /** When workspaces add addresses, backfill their token transfers up to the cursor. */
  private async backfillTracked(gen: number) {
    const s = this.state()
    const known = new Set((JSON.parse(s.tracked) as string[]).map((a) => a.toLowerCase()))
    const current = this.trackedFn()
    const added = current.filter((a) => !known.has(a.toLowerCase()))
    if (added.length && s.cursor >= this.deployment.deployBlock) {
      for (let from = this.deployment.deployBlock; from <= s.cursor; from += this.cfg.chunk) {
        await this.indexRange(gen, from, Math.min(s.cursor, from + this.cfg.chunk - 1), added, false, true)
      }
    }
    if (gen !== this.generation) throw new StaleSync()
    if (added.length || current.length !== known.size) {
      this.db.prepare('UPDATE sync_state SET tracked = ? WHERE chain_id = ?').run(JSON.stringify(current), this.chainId)
    }
  }
}
