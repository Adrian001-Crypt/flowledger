import { describe, expect, it } from 'vitest'
import { buildDemoDataset, DEMO } from '../../lib/demo'
import { escrowHeld, milestoneView } from '../domain'
import { buildFlows, computeOverview, computeTasks, makeScope, monthlyCashflow } from '../metrics'
import { demoWorkspace } from '../../lib/demo'
import { workspaceAddresses } from '../workspace'

const NOW = 1_793_500_000
const d = buildDemoDataset(NOW)
const studioScope = makeScope(workspaceAddresses(demoWorkspace))
const all = { from: 0, to: NOW }

describe('demo dataset consistency', () => {
  it('projects, events and transfers agree', () => {
    for (const p of d.projects) {
      const funded = d.events.filter((e) => e.name === 'ProjectFunded' && e.args.projectId === p.id.toString()).reduce((a, e) => a + BigInt(String(e.args.amount)), 0n)
      expect(funded).toBe(p.funded)
      const released = d.events.filter((e) => e.name === 'MilestoneReleased' && e.args.projectId === p.id.toString()).reduce((a, e) => a + BigInt(String(e.args.amount)), 0n)
      expect(released).toBe(p.released)
    }
    expect(d.transfers.every((t) => t.txHash === null)).toBe(true) // demo never fakes tx hashes
  })
  it('events are chronological', () => {
    for (let i = 1; i < d.events.length; i++) expect(d.events[i].timestamp).toBeGreaterThanOrEqual(d.events[i - 1].timestamp)
  })
})

describe('overview metrics', () => {
  const o = computeOverview(d, studioScope, all)
  it('counts escrow once per project, from the right side', () => {
    expect(o.escrowAsPayer).toBe(0n)
    expect(o.escrowAsPayee).toBe(d.projects.reduce((a, p) => a + escrowHeld(p), 0n))
  })
  it('excludes internal moves and custody from paid/received', () => {
    // Studio received 2,000 + 1,800 from clients. Splits and schedules to members are internal.
    expect(o.received).toBe(3_800_000_000n)
    expect(o.paid).toBe(0n)
  })
  it('client view: deposits are not payments', () => {
    const helio = computeOverview(d, makeScope([DEMO.helio]), all)
    expect(helio.paid).toBe(2_000_000_000n) // only the released milestone
    expect(helio.escrowAsPayer).toBe(8_000_000_000n)
    expect(helio.awaitingYourReview.count).toBe(1)
  })
  it('claimable includes expired reviews and due scheduled payments', () => {
    expect(o.claimableNow.amount).toBe(3_600_000_000n + 400_000_000n)
  })
})

describe('tasks', () => {
  it('payer sees review task, payee sees release-after-review task', () => {
    const helioTasks = computeTasks(d, makeScope([DEMO.helio]))
    expect(helioTasks.some((t) => t.kind === 'review-delivery')).toBe(true)
    expect(helioTasks.some((t) => t.kind === 'fund-project')).toBe(true)
    const studioTasks = computeTasks(d, studioScope)
    expect(studioTasks.some((t) => t.kind === 'release-after-review')).toBe(true)
    expect(studioTasks.some((t) => t.kind === 'claim-payment')).toBe(true)
  })
})

describe('milestone views', () => {
  it('derives in-review / review-expired / reclaimable from time', () => {
    const p = { ...d.projects[0], milestones: d.projects[0].milestones.map((m) => ({ ...m })) }
    const m = p.milestones[1]
    expect(milestoneView(p, m, NOW)).toBe('in-review')
    expect(milestoneView(p, m, m.submittedAt + p.reviewPeriod)).toBe('review-expired')
    const pending = { ...p.milestones[2] }
    expect(milestoneView(p, pending, pending.dueDate + 7 * 86_400)).toBe('reclaimable')
    expect(milestoneView(p, { ...pending, everSubmitted: true }, pending.dueDate + 30 * 86_400)).toBe('revision-requested')
  })
})

describe('flows & cash flow', () => {
  it('every flow carries a traceable reference', () => {
    const flows = buildFlows(d)
    expect(flows.length).toBeGreaterThan(0)
    expect(flows.every((f) => f.ref.length > 0)).toBe(true)
  })
  it('monthly in/out nets correctly', () => {
    const m = monthlyCashflow(d, studioScope, 12)
    for (const row of m) expect(row.net).toBe(row.inflow - row.outflow)
  })
})
