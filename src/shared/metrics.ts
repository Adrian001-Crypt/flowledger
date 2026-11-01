import type { Address, Hex } from 'viem'
import { escrowHeld, milestoneView, paymentView, type Dataset } from './domain'

/**
 * Metric definitions (also shown in the UI next to each tile):
 *
 * - Settled payment flows are derived from contract events, never from wallet transfers, so a
 *   deposit into escrow is NOT counted as "paid" — it is custody. Value counts as paid/received
 *   only when it reaches the counterparty (escrow release, settlement, split payment, scheduled
 *   payment release). Refunds back to a payer are reported separately.
 * - Scope is a set of addresses (connected wallet, or all workspace addresses). Flows where both
 *   sides are in scope are "internal" and excluded from paid/received.
 */
export type FlowType =
  | 'escrow-release'
  | 'settlement-payee'
  | 'settlement-refund'
  | 'reclaim-refund'
  | 'split-payment'
  | 'schedule-release'
  | 'schedule-refund'
  | 'escrow-deposit'
  | 'schedule-deposit'

export const PAYMENT_FLOWS: FlowType[] = ['escrow-release', 'settlement-payee', 'split-payment', 'schedule-release']
export const REFUND_FLOWS: FlowType[] = ['settlement-refund', 'reclaim-refund', 'schedule-refund']
export const CUSTODY_FLOWS: FlowType[] = ['escrow-deposit', 'schedule-deposit']

export interface Flow {
  type: FlowType
  timestamp: number
  from: Address
  to: Address | 'escrow' | 'schedule'
  amount: bigint
  projectId: bigint | null
  ref: string
  txHash: Hex | null
}

const lc = (a: string) => a.toLowerCase()

export function buildFlows(d: Dataset): Flow[] {
  const projects = new Map(d.projects.map((p) => [p.id.toString(), p]))
  const payments = new Map(d.payments.map((p) => [p.id.toString(), p]))
  const flows: Flow[] = []
  for (const e of d.events) {
    const a = e.args
    const pid = a.projectId !== undefined ? String(a.projectId) : null
    const p = pid ? projects.get(pid) : undefined
    const base = { timestamp: e.timestamp, txHash: e.txHash, projectId: pid ? BigInt(pid) : null }
    switch (e.name) {
      case 'ProjectFunded':
        flows.push({ ...base, type: 'escrow-deposit', from: String(a.from) as Address, to: 'escrow', amount: BigInt(String(a.amount)), ref: `Project #${pid}` })
        break
      case 'MilestoneReleased':
        if (p) flows.push({ ...base, type: 'escrow-release', from: p.payer, to: String(a.payee) as Address, amount: BigInt(String(a.amount)), ref: `Project #${pid} · M${Number(a.milestoneIndex) + 1}` })
        break
      case 'MilestoneReclaimed':
        if (p && BigInt(String(a.refunded)) > 0n) flows.push({ ...base, type: 'reclaim-refund', from: p.payer, to: p.payer, amount: BigInt(String(a.refunded)), ref: `Project #${pid} · M${Number(a.milestoneIndex) + 1}` })
        break
      case 'ProjectSettled':
        if (p) {
          if (BigInt(String(a.payeeAmount)) > 0n) flows.push({ ...base, type: 'settlement-payee', from: p.payer, to: p.payee, amount: BigInt(String(a.payeeAmount)), ref: `Project #${pid} settlement` })
          if (BigInt(String(a.payerAmount)) > 0n) flows.push({ ...base, type: 'settlement-refund', from: p.payer, to: p.payer, amount: BigInt(String(a.payerAmount)), ref: `Project #${pid} settlement` })
        }
        break
      case 'SplitPayment': {
        const s = d.splits.find((x) => x.id.toString() === String(a.splitId))
        if (s) flows.push({ ...base, projectId: s.projectId, type: 'split-payment', from: s.payer, to: String(a.recipient) as Address, amount: BigInt(String(a.amount)), ref: s.title ?? `Split #${a.splitId}` })
        break
      }
      case 'PaymentScheduled':
        flows.push({ ...base, projectId: null, type: 'schedule-deposit', from: String(a.payer) as Address, to: 'schedule', amount: BigInt(String(a.amount)), ref: payments.get(String(a.paymentId))?.title ?? `Payment #${a.paymentId}` })
        break
      case 'PaymentReleased': {
        const sp = payments.get(String(a.paymentId))
        if (sp) flows.push({ ...base, projectId: null, type: 'schedule-release', from: sp.payer, to: sp.payee, amount: BigInt(String(a.amount)), ref: sp.title ?? `Payment #${a.paymentId}` })
        break
      }
      case 'PaymentCancelled': {
        const sp = payments.get(String(a.paymentId))
        if (sp) flows.push({ ...base, projectId: null, type: 'schedule-refund', from: sp.payer, to: sp.payer, amount: BigInt(String(a.amount)), ref: sp.title ?? `Payment #${a.paymentId}` })
        break
      }
    }
  }
  return flows.sort((x, y) => y.timestamp - x.timestamp)
}

export interface Range {
  from: number // unix seconds inclusive
  to: number
}

export function inScope(scope: Set<string>, a: string) {
  return scope.has(lc(a))
}

export function makeScope(addresses: (string | null | undefined)[]): Set<string> {
  return new Set(addresses.filter(Boolean).map((a) => lc(a as string)))
}

export interface Overview {
  escrowAsPayer: bigint // still held in escrow for projects the scope pays for
  escrowAsPayee: bigint // still held in escrow for projects paying the scope
  awaitingYourReview: { amount: bigint; count: number }
  awaitingClient: { amount: bigint; count: number }
  claimableNow: { amount: bigint; count: number }
  scheduledOutgoing: bigint // funded, not yet due, scope is payer
  paid: bigint // in range
  received: bigint // in range
  refunded: bigint // in range, back to scope
  upcoming: { kind: 'milestone' | 'payment'; at: number; title: string; amount: bigint; href: string; direction: 'in' | 'out' | 'internal' }[]
}

export function computeOverview(d: Dataset, scope: Set<string>, range: Range, flows = buildFlows(d)): Overview {
  const o: Overview = {
    escrowAsPayer: 0n,
    escrowAsPayee: 0n,
    awaitingYourReview: { amount: 0n, count: 0 },
    awaitingClient: { amount: 0n, count: 0 },
    claimableNow: { amount: 0n, count: 0 },
    scheduledOutgoing: 0n,
    paid: 0n,
    received: 0n,
    refunded: 0n,
    upcoming: [],
  }
  const horizon = d.now + 30 * 86_400
  for (const p of d.projects) {
    const payer = inScope(scope, p.payer)
    const payee = inScope(scope, p.payee)
    const held = escrowHeld(p)
    if (payer) o.escrowAsPayer += held
    else if (payee) o.escrowAsPayee += held
    for (const m of p.milestones) {
      const v = milestoneView(p, m, d.now)
      if (v === 'in-review') {
        if (payer) {
          o.awaitingYourReview.amount += m.amount
          o.awaitingYourReview.count++
        } else if (payee) {
          o.awaitingClient.amount += m.amount
          o.awaitingClient.count++
        }
      }
      if (v === 'review-expired' && payee) {
        o.claimableNow.amount += m.amount
        o.claimableNow.count++
      }
      if ((v === 'awaiting-delivery' || v === 'unfunded') && m.dueDate <= horizon && m.dueDate >= d.now && (payer || payee)) {
        o.upcoming.push({ kind: 'milestone', at: m.dueDate, title: `${p.name ?? `Project #${p.id}`} · ${m.title}`, amount: m.amount, href: `/projects/${p.id}`, direction: payer && payee ? 'internal' : payer ? 'out' : 'in' })
      }
    }
  }
  for (const sp of d.payments) {
    const v = paymentView(sp, d.now)
    const payer = inScope(scope, sp.payer)
    const payee = inScope(scope, sp.payee)
    if (v === 'claimable' && payee) {
      o.claimableNow.amount += sp.amount
      o.claimableNow.count++
    }
    if (v === 'scheduled' && payer) o.scheduledOutgoing += sp.amount
    if (v === 'scheduled' && (payer || payee) && sp.releaseAt <= horizon) {
      o.upcoming.push({ kind: 'payment', at: sp.releaseAt, title: sp.title ?? `Payment #${sp.id}`, amount: sp.amount, href: `/schedules`, direction: payer && payee ? 'internal' : payer ? 'out' : 'in' })
    }
  }
  o.upcoming.sort((a, b) => a.at - b.at)
  for (const f of flows) {
    if (f.timestamp < range.from || f.timestamp > range.to) continue
    if (REFUND_FLOWS.includes(f.type)) {
      if (inScope(scope, f.from)) o.refunded += f.amount
      continue
    }
    if (!PAYMENT_FLOWS.includes(f.type) || typeof f.to !== 'string' || f.to === 'escrow' || f.to === 'schedule') continue
    const fromIn = inScope(scope, f.from)
    const toIn = inScope(scope, f.to)
    if (fromIn && !toIn) o.paid += f.amount
    if (toIn && !fromIn) o.received += f.amount
  }
  return o
}

export interface Task {
  id: string
  kind: 'review-delivery' | 'release-after-review' | 'claim-payment' | 'submit-delivery' | 'fund-project' | 'reclaim-overdue'
  title: string
  detail: string
  amount: bigint
  at: number
  href: string
  urgency: 'high' | 'normal'
}

/** Things the scope can act on right now. Also used for in-app notifications. */
export function computeTasks(d: Dataset, scope: Set<string>): Task[] {
  const tasks: Task[] = []
  for (const p of d.projects) {
    const name = p.name ?? `Project #${p.id}`
    const payer = inScope(scope, p.payer)
    const payee = inScope(scope, p.payee)
    if (p.status === 'Draft' && payer) {
      tasks.push({ id: `fund-${p.id}`, kind: 'fund-project', title: `Fund ${name}`, detail: 'Escrow is empty; the payee cannot start submitting deliveries.', amount: p.total, at: p.createdAt, href: `/projects/${p.id}`, urgency: 'normal' })
    }
    for (const m of p.milestones) {
      const v = milestoneView(p, m, d.now)
      const base = { amount: m.amount, href: `/projects/${p.id}` }
      if (v === 'in-review' && payer) {
        const left = m.submittedAt + p.reviewPeriod - d.now
        tasks.push({ ...base, id: `review-${p.id}-${m.index}`, kind: 'review-delivery', title: `Review "${m.title}"`, detail: `${name}. Approve or request changes within ${Math.max(0, Math.ceil(left / 3600))}h, otherwise the payee can release it.`, at: m.submittedAt, urgency: left < 86_400 ? 'high' : 'normal' })
      }
      if (v === 'review-expired' && payee) {
        tasks.push({ ...base, id: `timeout-${p.id}-${m.index}`, kind: 'release-after-review', title: `Release "${m.title}"`, detail: `${name}. The review period elapsed without a response; you may release this milestone.`, at: m.submittedAt + p.reviewPeriod, urgency: 'high' })
      }
      if ((v === 'awaiting-delivery' || v === 'overdue' || v === 'revision-requested') && payee) {
        tasks.push({ ...base, id: `submit-${p.id}-${m.index}`, kind: 'submit-delivery', title: `Deliver "${m.title}"`, detail: `${name}. ${v === 'overdue' ? 'Past due date.' : v === 'revision-requested' ? 'Changes were requested.' : 'Funded and ready.'}`, at: m.dueDate, urgency: v === 'overdue' ? 'high' : 'normal' })
      }
      if (v === 'reclaimable' && payer) {
        tasks.push({ ...base, id: `reclaim-${p.id}-${m.index}`, kind: 'reclaim-overdue', title: `Overdue: "${m.title}"`, detail: `${name}. Never delivered and past the grace period. You may reclaim it.`, at: m.dueDate, urgency: 'normal' })
      }
    }
  }
  for (const sp of d.payments) {
    if (paymentView(sp, d.now) === 'claimable' && (inScope(scope, sp.payee) || inScope(scope, sp.payer))) {
      tasks.push({ id: `claim-${sp.id}`, kind: 'claim-payment', title: `Execute "${sp.title ?? `Payment #${sp.id}`}"`, detail: 'Release time reached. Anyone can execute it; funds always go to the payee.', amount: sp.amount, at: sp.releaseAt, href: '/schedules', urgency: 'high' })
    }
  }
  return tasks.sort((a, b) => (a.urgency === b.urgency ? a.at - b.at : a.urgency === 'high' ? -1 : 1))
}

/** Monthly cash flow from token transfers touching tracked addresses (wallet view, includes custody moves). */
export function monthlyCashflow(d: Dataset, scope: Set<string>, months = 6) {
  const buckets = new Map<string, { month: string; inflow: bigint; outflow: bigint }>()
  const now = new Date(d.now * 1000)
  for (let i = months - 1; i >= 0; i--) {
    const dt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1))
    const key = dt.toISOString().slice(0, 7)
    buckets.set(key, { month: key, inflow: 0n, outflow: 0n })
  }
  for (const t of d.transfers) {
    const key = new Date(t.timestamp * 1000).toISOString().slice(0, 7)
    const b = buckets.get(key)
    if (!b) continue
    const fromIn = inScope(scope, t.from)
    const toIn = inScope(scope, t.to)
    if (toIn && !fromIn) b.inflow += t.amount
    if (fromIn && !toIn) b.outflow += t.amount
  }
  return [...buckets.values()].map((b) => ({ ...b, net: b.inflow - b.outflow }))
}
