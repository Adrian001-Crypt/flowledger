import type { Address, Hex, PublicClient } from 'viem'
import { flowEscrowAbi, flowScheduleAbi } from '../shared/abis.generated'
import type { ReadyDeployment } from '../shared/deployments'
import {
  MilestoneStatus,
  PaymentStatus,
  ProjectStatus,
  type ChainEvent,
  type Coverage,
  type Dataset,
  type Project,
  type ScheduledPayment,
} from '../shared/domain'
import { decodeChainEvent, erc20TransferAbi, sortEvents, splitsFromEvents, transfersFromEvents } from '../shared/events'
import { hashJson } from '../shared/hash'
import { parseMemoMetadata, parseProjectMetadata } from '../shared/metadata'
import { api, type IndexerStatus } from './api'

const ZERO32 = `0x${'0'.repeat(64)}`

/** Fetch content-addressed metadata and keep only entries whose hash verifies. */
async function loadBlobs(hashes: string[]): Promise<{ blobs: Map<string, unknown>; incomplete: boolean }> {
  const unique = [...new Set(hashes.map((h) => h.toLowerCase()).filter((h) => h !== ZERO32))]
  const out = new Map<string, unknown>()
  if (!unique.length) return { blobs: out, incomplete: false }
  // A failed batch only loses its own entries: on-chain state is still shown, names fall back to ids.
  const { blobs, incomplete } = await api.getBlobsAll(unique)
  for (const [h, content] of Object.entries(blobs)) {
    if (hashJson(content).toLowerCase() === h.toLowerCase()) out.set(h.toLowerCase(), content)
  }
  return { blobs: out, incomplete }
}

/** Read logs directly from RPC (no indexer, or the blocks it has not indexed yet). Chunked; JSON-safe output. */
async function readEventsDirect(client: PublicClient, dep: ReadyDeployment, tracked: Address[], toBlock: bigint, fromBlock = BigInt(dep.deployBlock)): Promise<ChainEvent[]> {
  const chunk = 5_000n
  const sources: [ChainEvent['contract'], Address][] = [
    ['escrow', dep.contracts.FlowEscrow],
    ['splitter', dep.contracts.FlowSplitter],
    ['schedule', dep.contracts.FlowSchedule],
  ]
  const raw: { contract: ChainEvent['contract']; log: Awaited<ReturnType<PublicClient['getLogs']>>[number] }[] = []
  for (let from = fromBlock; from <= toBlock; from += chunk) {
    const to = from + chunk - 1n > toBlock ? toBlock : from + chunk - 1n
    for (const [contract, address] of sources) {
      const logs = await client.getLogs({ address, fromBlock: from, toBlock: to })
      raw.push(...logs.map((log) => ({ contract, log })))
    }
    if (tracked.length) {
      const ev = erc20TransferAbi[0]
      const [outgoing, incoming] = await Promise.all([
        client.getLogs({ address: dep.usdc, event: ev, args: { from: tracked }, fromBlock: from, toBlock: to }),
        client.getLogs({ address: dep.usdc, event: ev, args: { to: tracked }, fromBlock: from, toBlock: to }),
      ])
      const seen = new Set<string>()
      for (const log of [...outgoing, ...incoming]) {
        const k = `${log.transactionHash}:${log.logIndex}`
        if (seen.has(k)) continue
        seen.add(k)
        raw.push({ contract: 'token', log })
      }
    }
  }
  const blockTimes = new Map<bigint, number>()
  for (const b of new Set(raw.map((r) => r.log.blockNumber!))) {
    const blk = await client.getBlock({ blockNumber: b })
    blockTimes.set(b, Number(blk.timestamp))
  }
  return sortEvents(
    raw
      .map((r) => decodeChainEvent(dep.chainId, r.contract, r.log, blockTimes.get(r.log.blockNumber!) ?? 0))
      .filter((e): e is ChainEvent => e !== null),
  )
}

export interface ChainLoadResult {
  dataset: Dataset
  indexer: IndexerStatus | null
  historySource: 'indexer' | 'direct-rpc'
  metadataOnline: boolean
}

export async function loadChainDataset(
  client: PublicClient,
  dep: ReadyDeployment,
  opts: { useIndexer: boolean; tracked: Address[] },
): Promise<ChainLoadResult> {
  // Every state read below is pinned to this block, so the snapshot is internally consistent.
  const head = await client.getBlock()
  const at = { blockNumber: head.number }
  const now = Number(head.timestamp)

  const [projectCount, paymentCount] = await Promise.all([
    client.readContract({ address: dep.contracts.FlowEscrow, abi: flowEscrowAbi, functionName: 'projectCount', ...at }),
    client.readContract({ address: dep.contracts.FlowSchedule, abi: flowScheduleAbi, functionName: 'paymentCount', ...at }),
  ])

  const pids = Array.from({ length: Number(projectCount) }, (_, i) => BigInt(i + 1))
  const rawProjects = await Promise.all(
    pids.map(async (id) => {
      const [p, ms] = await Promise.all([
        client.readContract({ address: dep.contracts.FlowEscrow, abi: flowEscrowAbi, functionName: 'getProject', args: [id], ...at }),
        client.readContract({ address: dep.contracts.FlowEscrow, abi: flowEscrowAbi, functionName: 'getMilestones', args: [id], ...at }),
      ])
      return { id, p, ms }
    }),
  )
  const sids = Array.from({ length: Number(paymentCount) }, (_, i) => BigInt(i + 1))
  const rawPayments = await Promise.all(
    sids.map(async (id) => ({ id, p: await client.readContract({ address: dep.contracts.FlowSchedule, abi: flowScheduleAbi, functionName: 'getPayment', args: [id], ...at }) })),
  )

  let events: ChainEvent[]
  let indexer: IndexerStatus | null = null
  let historySource: ChainLoadResult['historySource'] = 'direct-rpc'
  const r = opts.useIndexer ? await api.events(dep.chainId).catch(() => null) : null
  if (r && !r.status.lastError) {
    // The indexer covers deployBlock..cursor (same response, so consistent). Blocks it has not reached
    // yet are read from RPC up to the head the contract state was read at, so history and state agree.
    // The tail uses the indexer's own (backfilled) address list, so token coverage stays one set.
    const cursor = BigInt(r.status.cursor)
    const gap = cursor < head.number ? await readEventsDirect(client, dep, r.status.trackedAddresses, head.number, cursor + 1n) : []
    events = sortEvents([...r.events.filter((e) => BigInt(e.blockNumber) <= head.number), ...gap])
    indexer = r.status
    historySource = 'indexer'
  } else {
    // No indexer, or it is failing right now: read the full history from RPC instead.
    events = await readEventsDirect(client, dep, opts.tracked, head.number)
  }

  const splitRefs = events.filter((e) => e.name === 'SplitExecuted').map((e) => String(e.args.refHash))
  const { blobs, incomplete: metadataIncomplete } = await loadBlobs([
    ...rawProjects.map((r) => r.p.metadataHash),
    ...rawPayments.map((r) => r.p.memoHash),
    ...splitRefs,
  ])
  const metadataOnline = !metadataIncomplete && (blobs.size > 0 || (rawProjects.length === 0 && rawPayments.length === 0))

  const projects: Project[] = rawProjects.map(({ id, p, ms }) => {
    // Structure is validated per item: one malformed blob degrades to on-chain data for that project only.
    const meta = parseProjectMetadata(blobs.get(p.metadataHash.toLowerCase()))
    return {
      id,
      origin: 'chain',
      payer: p.payer,
      payee: p.payee,
      status: ProjectStatus[p.status],
      reviewPeriod: Number(p.reviewPeriod),
      createdAt: Number(p.createdAt),
      total: p.total,
      funded: p.funded,
      released: p.released,
      refunded: p.refunded,
      settlementNonce: BigInt(p.settlementNonce),
      metadataHash: p.metadataHash,
      name: meta?.name ?? null,
      description: meta?.description ?? null,
      metadataVerified: !!meta,
      milestones: ms.map((m, i) => ({
        index: i,
        title: meta?.milestones[i]?.title || `Milestone ${i + 1}`,
        amount: m.amount,
        dueDate: Number(m.dueDate),
        submittedAt: Number(m.submittedAt),
        status: MilestoneStatus[m.status],
        everSubmitted: m.everSubmitted,
        rejections: m.rejections,
        deliveryHash: m.deliveryHash === ZERO32 ? null : (m.deliveryHash as Hex),
      })),
    }
  })

  const payments: ScheduledPayment[] = rawPayments.map(({ id, p }) => {
    const memo = parseMemoMetadata(blobs.get(p.memoHash.toLowerCase()))
    return {
      id,
      origin: 'chain',
      payer: p.payer,
      payee: p.payee,
      amount: p.amount,
      releaseAt: Number(p.releaseAt),
      createdAt: Number(p.createdAt),
      status: PaymentStatus[p.status],
      memoHash: p.memoHash,
      title: memo?.title ?? null,
      projectId: memo?.projectId ? BigInt(memo.projectId) : null,
    }
  })

  const titles = new Map<string, { title: string | null; projectId: bigint | null }>()
  for (const ref of splitRefs) {
    const memo = parseMemoMetadata(blobs.get(ref.toLowerCase()))
    titles.set(ref.toLowerCase(), { title: memo?.title ?? null, projectId: memo?.projectId ? BigInt(memo.projectId) : null })
  }

  const contractEvents = events.filter((e) => e.contract !== 'token')
  const tracked = indexer?.trackedAddresses ?? opts.tracked
  const coverage: Coverage = {
    chainId: dep.chainId,
    contracts: [dep.contracts.FlowEscrow, dep.contracts.FlowSplitter, dep.contracts.FlowSchedule],
    trackedAddresses: tracked,
    fromBlock: dep.deployBlock,
    toBlock: Number(head.number),
    indexedThrough: indexer ? indexer.cursor : null,
    headBlock: Number(head.number),
    fromTime: events[0]?.timestamp ?? null,
    toTime: now,
    source: historySource,
    note:
      historySource === 'indexer'
        ? indexer!.cursor < Number(head.number)
          ? `Events from the FlowLedger indexer through block ${indexer!.cursor}; blocks ${indexer!.cursor + 1}–${head.number} read from RPC in this browser.`
          : 'Events from the FlowLedger indexer (deduplicated by chain, tx hash and log index).'
        : 'Events read directly from RPC in this browser (no indexer). Slower; not persisted.',
  }

  return {
    dataset: {
      origin: 'chain',
      chainId: dep.chainId,
      now,
      projects,
      payments,
      splits: splitsFromEvents(contractEvents, titles),
      events: contractEvents,
      transfers: transfersFromEvents(events),
      coverage,
    },
    indexer,
    historySource,
    metadataOnline,
  }
}
