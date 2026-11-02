import type { Address, Hex } from 'viem'

// ---------------------------------------------------------------- on-chain enums (mirror Solidity)

export const ProjectStatus = ['None', 'Draft', 'Active', 'Completed', 'Cancelled', 'Settled'] as const
export type ProjectStatus = (typeof ProjectStatus)[number]
export const MilestoneStatus = ['Pending', 'Submitted', 'Released', 'Cancelled'] as const
export type MilestoneStatus = (typeof MilestoneStatus)[number]
export const PaymentStatus = ['None', 'Scheduled', 'Paid', 'Cancelled'] as const
export type PaymentStatus = (typeof PaymentStatus)[number]

/** Must match FlowEscrow constants. */
export const ESCROW_RULES = {
  maxMilestones: 20,
  minReviewSeconds: 86_400,
  maxReviewSeconds: 30 * 86_400,
  reclaimGraceSeconds: 7 * 86_400,
} as const
export const SCHEDULE_MAX_HORIZON_SECONDS = 5 * 365 * 86_400

// ---------------------------------------------------------------- normalized entities

export type DataOrigin = 'demo' | 'chain'

export interface Milestone {
  index: number
  title: string
  amount: bigint
  dueDate: number // unix seconds
  submittedAt: number
  status: MilestoneStatus
  everSubmitted: boolean
  rejections: number
  deliveryHash: Hex | null
}

export interface Project {
  id: bigint
  origin: DataOrigin
  payer: Address
  payee: Address
  status: ProjectStatus
  reviewPeriod: number
  createdAt: number
  total: bigint
  funded: bigint
  released: bigint
  refunded: bigint
  settlementNonce: bigint
  metadataHash: Hex
  /** Off-chain metadata; null if missing or hash mismatch. */
  name: string | null
  description: string | null
  metadataVerified: boolean
  milestones: Milestone[]
}

export interface ScheduledPayment {
  id: bigint
  origin: DataOrigin
  payer: Address
  payee: Address
  amount: bigint
  releaseAt: number
  createdAt: number
  status: PaymentStatus
  memoHash: Hex
  title: string | null
  projectId: bigint | null
}

export interface SplitRecord {
  id: bigint
  origin: DataOrigin
  payer: Address
  amount: bigint
  refHash: Hex
  title: string | null
  projectId: bigint | null
  timestamp: number
  txHash: Hex | null
  payments: { recipient: Address; bps: number; amount: bigint }[]
}

/** Normalized contract event, produced by the indexer or the direct-RPC reader. */
export interface ChainEvent {
  chainId: number
  contract: 'escrow' | 'splitter' | 'schedule' | 'token'
  name: string
  blockNumber: number
  blockHash: Hex | null
  txHash: Hex | null
  logIndex: number
  timestamp: number
  args: Record<string, string | number | boolean | string[]>
}

/** USDC ERC-20 Transfer touching a tracked address (treasury view). */
export interface TokenTransfer {
  chainId: number
  txHash: Hex | null
  logIndex: number
  blockNumber: number
  timestamp: number
  from: Address
  to: Address
  amount: bigint
}

export interface Coverage {
  chainId: number | null
  contracts: Address[]
  trackedAddresses: Address[]
  fromBlock: number | null
  toBlock: number | null
  /** Last block the indexer had processed; later blocks up to `toBlock` were read from RPC. Null without an indexer. */
  indexedThrough: number | null
  headBlock: number | null
  fromTime: number | null
  toTime: number | null
  source: 'demo-fixture' | 'indexer' | 'direct-rpc'
  note: string
}

export interface Dataset {
  origin: DataOrigin
  chainId: number | null
  now: number // unix seconds, chain time when available
  projects: Project[]
  payments: ScheduledPayment[]
  splits: SplitRecord[]
  events: ChainEvent[]
  transfers: TokenTransfer[]
  coverage: Coverage
}

// ---------------------------------------------------------------- derived (display) states

export type MilestoneView =
  | 'unfunded' // not covered by escrow yet
  | 'awaiting-delivery'
  | 'overdue' // past due, not yet reclaimable
  | 'reclaimable' // payer may reclaim (never delivered, past due + grace)
  | 'in-review'
  | 'review-expired' // payee may release
  | 'revision-requested'
  | 'released'
  | 'cancelled'

export function escrowHeld(p: Pick<Project, 'funded' | 'released' | 'refunded'>): bigint {
  return p.funded - p.released - p.refunded
}

/** Mirrors FlowEscrow._isCovered: escrow applied to unpaid milestones in index order. */
export function isCovered(p: Project, index: number): boolean {
  let need = 0n
  for (let i = 0; i <= index && i < p.milestones.length; i++) {
    const m = p.milestones[i]
    if (m.status === 'Pending' || m.status === 'Submitted') need += m.amount
  }
  return escrowHeld(p) >= need
}

export function milestoneView(p: Project, m: Milestone, now: number): MilestoneView {
  if (m.status === 'Released') return 'released'
  if (m.status === 'Cancelled') return 'cancelled'
  if (m.status === 'Submitted') {
    return now >= m.submittedAt + p.reviewPeriod ? 'review-expired' : 'in-review'
  }
  // Pending
  if (p.status === 'Active' && !m.everSubmitted && now >= m.dueDate + ESCROW_RULES.reclaimGraceSeconds) {
    return 'reclaimable'
  }
  if (m.everSubmitted) return 'revision-requested'
  if (p.status !== 'Active' || !isCovered(p, m.index)) return 'unfunded'
  if (now > m.dueDate) return 'overdue'
  return 'awaiting-delivery'
}

export type PaymentView = 'scheduled' | 'claimable' | 'paid' | 'cancelled'
export function paymentView(p: ScheduledPayment, now: number): PaymentView {
  if (p.status === 'Paid') return 'paid'
  if (p.status === 'Cancelled') return 'cancelled'
  return now >= p.releaseAt ? 'claimable' : 'scheduled'
}

export function projectProgress(p: Project) {
  const released = p.milestones.filter((m) => m.status === 'Released').length
  return { released, total: p.milestones.length }
}

// ---------------------------------------------------------------- state machine (documentation + UI)

export interface Transition {
  from: string
  to: string
  action: string
  actor: 'payer' | 'payee' | 'either party' | 'anyone'
  guard: string
}

export const ESCROW_TRANSITIONS: Transition[] = [
  { from: '—', to: 'Draft', action: 'createProject', actor: 'payer', guard: '1–20 milestones, amounts > 0, due dates in future, review 1–30 days' },
  { from: 'Draft', to: 'Cancelled', action: 'cancelUnfunded', actor: 'payer', guard: 'nothing funded' },
  { from: 'Draft | Active', to: 'Active', action: 'fund', actor: 'payer', guard: 'escrow + amount ≤ unpaid milestone total; exact amount received' },
  { from: 'Pending', to: 'Submitted', action: 'submitDelivery', actor: 'payee', guard: 'project Active; milestone and all earlier unpaid milestones covered by escrow' },
  { from: 'Submitted', to: 'Released', action: 'approveMilestone', actor: 'payer', guard: 'any time while Submitted' },
  { from: 'Submitted', to: 'Pending', action: 'rejectDelivery', actor: 'payer', guard: 'within review period; milestone stays protected from reclaim' },
  { from: 'Submitted', to: 'Released', action: 'releaseAfterReview', actor: 'payee', guard: 'review period elapsed without approve/reject' },
  { from: 'Pending', to: 'Cancelled', action: 'reclaimOverdue', actor: 'payer', guard: 'never submitted; now ≥ due date + 7 days; refunds escrow not needed by remaining milestones' },
  { from: 'Active', to: 'Settled', action: 'settle', actor: 'either party', guard: 'counterparty EIP-712 signature; payee + payer amounts = escrow; nonce; deadline' },
  { from: 'Active', to: 'Completed | Cancelled', action: '(automatic)', actor: 'anyone', guard: 'no Pending/Submitted milestones remain' },
]

export const SCHEDULE_TRANSITIONS: Transition[] = [
  { from: '—', to: 'Scheduled', action: 'schedule', actor: 'payer', guard: 'amount > 0; releaseAt in (now, now + 5y]; funds pulled now' },
  { from: 'Scheduled', to: 'Paid', action: 'release', actor: 'anyone', guard: 'now ≥ releaseAt; always pays payee' },
  { from: 'Scheduled', to: 'Cancelled', action: 'cancel', actor: 'payer', guard: 'now < releaseAt (strict); refunds payer' },
]
