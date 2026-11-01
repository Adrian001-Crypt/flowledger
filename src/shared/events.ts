import { decodeEventLog, type Abi, type Address, type Hex, type Log } from 'viem'
import { flowEscrowAbi, flowScheduleAbi, flowSplitterAbi } from './abis.generated'
import type { ChainEvent, SplitRecord, TokenTransfer } from './domain'

export const erc20TransferAbi = [
  {
    type: 'event',
    name: 'Transfer',
    inputs: [
      { name: 'from', type: 'address', indexed: true },
      { name: 'to', type: 'address', indexed: true },
      { name: 'value', type: 'uint256', indexed: false },
    ],
  },
] as const

const abiFor: Record<ChainEvent['contract'], Abi> = {
  escrow: flowEscrowAbi,
  splitter: flowSplitterAbi,
  schedule: flowScheduleAbi,
  token: erc20TransferAbi,
}

function plain(v: unknown): string | number | boolean | string[] {
  if (typeof v === 'bigint') return v.toString()
  if (Array.isArray(v)) return v.map((x) => (typeof x === 'bigint' ? x.toString() : String(x)))
  if (typeof v === 'number' || typeof v === 'boolean') return v
  return String(v)
}

/** Decode a raw log from a known contract into a JSON-safe ChainEvent. Returns null for unknown topics. */
export function decodeChainEvent(
  chainId: number,
  contract: ChainEvent['contract'],
  log: Pick<Log, 'data' | 'topics' | 'blockNumber' | 'blockHash' | 'transactionHash' | 'logIndex'>,
  timestamp: number,
): ChainEvent | null {
  try {
    const decoded = decodeEventLog({ abi: abiFor[contract], data: log.data, topics: log.topics as [Hex, ...Hex[]] })
    const args: ChainEvent['args'] = {}
    for (const [k, v] of Object.entries((decoded.args ?? {}) as Record<string, unknown>)) args[k] = plain(v)
    return {
      chainId,
      contract,
      name: String(decoded.eventName),
      blockNumber: Number(log.blockNumber ?? 0n),
      blockHash: log.blockHash ?? null,
      txHash: log.transactionHash ?? null,
      logIndex: Number(log.logIndex ?? 0),
      timestamp,
      args,
    }
  } catch {
    return null
  }
}

export function eventKey(e: Pick<ChainEvent, 'chainId' | 'txHash' | 'logIndex'>) {
  return `${e.chainId}:${e.txHash}:${e.logIndex}`
}

/** Order by block then log index (Arc timestamps are non-decreasing, not strictly increasing). */
export function sortEvents<T extends Pick<ChainEvent, 'blockNumber' | 'logIndex'>>(events: T[]): T[] {
  return [...events].sort((a, b) => a.blockNumber - b.blockNumber || a.logIndex - b.logIndex)
}

export function splitsFromEvents(events: ChainEvent[], titles: Map<string, { title: string | null; projectId: bigint | null }>): SplitRecord[] {
  const byId = new Map<string, SplitRecord>()
  for (const e of sortEvents(events)) {
    if (e.contract !== 'splitter') continue
    const id = String(e.args.splitId)
    if (e.name === 'SplitExecuted') {
      const ref = String(e.args.refHash) as Hex
      const meta = titles.get(ref.toLowerCase())
      byId.set(id, {
        id: BigInt(id),
        origin: 'chain',
        payer: String(e.args.payer) as Address,
        amount: BigInt(String(e.args.amount)),
        refHash: ref,
        title: meta?.title ?? null,
        projectId: meta?.projectId ?? null,
        timestamp: e.timestamp,
        txHash: e.txHash,
        payments: [],
      })
    } else if (e.name === 'SplitPayment') {
      byId.get(id)?.payments.push({
        recipient: String(e.args.recipient) as Address,
        bps: Number(e.args.bps),
        amount: BigInt(String(e.args.amount)),
      })
    }
  }
  return [...byId.values()].sort((a, b) => Number(b.id - a.id))
}

export function transfersFromEvents(events: ChainEvent[]): TokenTransfer[] {
  return events
    .filter((e) => e.contract === 'token' && e.name === 'Transfer')
    .map((e) => ({
      chainId: e.chainId,
      txHash: e.txHash,
      logIndex: e.logIndex,
      blockNumber: e.blockNumber,
      timestamp: e.timestamp,
      from: String(e.args.from) as Address,
      to: String(e.args.to) as Address,
      amount: BigInt(String(e.args.value)),
    }))
}

/** Human-readable one-line summary of an event for activity feeds. */
export function describeEvent(e: ChainEvent, fmt: (units: bigint) => string, label: (a: string) => string): string {
  const a = e.args
  const amt = (k: string) => fmt(BigInt(String(a[k] ?? '0')))
  switch (e.name) {
    case 'ProjectCreated':
      return `Project #${a.projectId} created by ${label(String(a.payer))} for ${label(String(a.payee))} · ${amt('total')} across ${a.milestoneCount} milestones`
    case 'MilestonesDefined':
      return `Milestone schedule recorded for project #${a.projectId}`
    case 'ProjectFunded':
      return `${amt('amount')} deposited into escrow for project #${a.projectId} (total funded ${amt('totalFunded')})`
    case 'ProjectCancelled':
      return `Project #${a.projectId} cancelled`
    case 'DeliverySubmitted':
      return `Delivery submitted for milestone ${Number(a.milestoneIndex) + 1} of project #${a.projectId}`
    case 'DeliveryRejected':
      return `Changes requested on milestone ${Number(a.milestoneIndex) + 1} of project #${a.projectId}`
    case 'MilestoneReleased':
      return `${amt('amount')} released to ${label(String(a.payee))} for milestone ${Number(a.milestoneIndex) + 1} of project #${a.projectId}${a.byTimeout ? ' (review period elapsed)' : ''}`
    case 'MilestoneReclaimed':
      return `Milestone ${Number(a.milestoneIndex) + 1} of project #${a.projectId} reclaimed by payer · ${amt('refunded')} refunded`
    case 'ProjectSettled':
      return `Project #${a.projectId} settled by mutual agreement · ${amt('payeeAmount')} to payee, ${amt('payerAmount')} to payer`
    case 'SettlementNonceBumped':
      return `Outstanding settlement offers for project #${a.projectId} invalidated`
    case 'ProjectCompleted':
      return `Project #${a.projectId} completed`
    case 'SplitExecuted':
      return `Split #${a.splitId}: ${amt('amount')} distributed by ${label(String(a.payer))} to ${a.recipientCount} recipients`
    case 'SplitPayment':
      return `${amt('amount')} to ${label(String(a.recipient))} (split #${a.splitId})`
    case 'PaymentScheduled':
      return `${amt('amount')} scheduled to ${label(String(a.payee))} (payment #${a.paymentId})`
    case 'PaymentReleased':
      return `Scheduled payment #${a.paymentId} paid: ${amt('amount')} to ${label(String(a.payee))}`
    case 'PaymentCancelled':
      return `Scheduled payment #${a.paymentId} cancelled · ${amt('amount')} refunded`
    case 'Transfer':
      return `${amt('value')} from ${label(String(a.from))} to ${label(String(a.to))}`
    default:
      return e.name
  }
}
