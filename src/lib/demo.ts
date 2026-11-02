import type { Address, Hex } from 'viem'
import type { ChainEvent, Dataset, Milestone, Project, ScheduledPayment } from '../shared/domain'
import { splitsFromEvents, transfersFromEvents } from '../shared/events'
import { previewSplit, USDC_UNIT } from '../shared/amounts'
import type { Workspace } from '../shared/workspace'

/**
 * DEMO DATA. A single coherent story used when no wallet/chain is involved:
 * Northwind Studio (design studio) works for Helio Labs and Quanta Health.
 * Addresses are obvious placeholders (0xDE00…); transaction hashes are null, so the UI never
 * renders explorer links or anything that looks like on-chain proof.
 */
const A = (n: number) => `0xde${n.toString(16).padStart(38, '0')}` as Address
export const DEMO = {
  helio: A(0x101), // client
  quanta: A(0x102), // client
  studio: A(0x201), // Northwind treasury (payee)
  mia: A(0x301),
  leo: A(0x302),
  ava: A(0x303), // finance lead
  escrow: A(0xe01),
  splitter: A(0xe02),
  schedule: A(0xe03),
  tools: A(0x401),
}

const u = (n: number) => BigInt(Math.round(n * 100)) * (USDC_UNIT / 100n)
const DAY = 86_400

export const demoWorkspace: Workspace = {
  id: 'demo',
  name: 'Northwind Studio',
  description: 'Independent brand & product design studio. Three partners, clients paid in USDC on Arc.',
  contactEmail: 'finance@northwind.example',
  createdAt: '2026-07-01T09:00:00Z',
  members: [
    { address: DEMO.studio, name: 'Northwind Treasury', role: 'owner', title: 'Studio receiving wallet', addedAt: '2026-07-01T09:00:00Z' },
    { address: DEMO.mia, name: 'Mia Chen', role: 'owner', title: 'Creative Director', email: 'mia@northwind.example', addedAt: '2026-07-01T09:00:00Z' },
    { address: DEMO.leo, name: 'Leo Martins', role: 'manager', title: 'Product Designer', email: 'leo@northwind.example', addedAt: '2026-07-02T09:00:00Z' },
    { address: DEMO.ava, name: 'Ava Okafor', role: 'manager', title: 'Finance Lead', email: 'ava@northwind.example', addedAt: '2026-07-02T09:00:00Z' },
  ],
  addressBook: [
    { address: DEMO.studio, label: 'Northwind Treasury', kind: 'treasury' },
    { address: DEMO.mia, label: 'Mia Chen', kind: 'member' },
    { address: DEMO.leo, label: 'Leo Martins', kind: 'member' },
    { address: DEMO.ava, label: 'Ava Okafor', kind: 'member' },
    { address: DEMO.helio, label: 'Helio Labs', kind: 'client', note: 'Brand system engagement' },
    { address: DEMO.quanta, label: 'Quanta Health', kind: 'client', note: 'Mobile app UI' },
  ],
  budgets: [
    { id: 'b1', projectId: '1', category: 'Helio Brand System', amount: (u(3_200)).toString(), alertPercent: 80, note: 'Contractor & tooling spend' },
    { id: 'b2', projectId: '2', category: 'Quanta App UI', amount: (u(2_500)).toString(), alertPercent: 75 },
    { id: 'b3', projectId: null, category: 'Studio operations', amount: (u(3_000)).toString(), alertPercent: 90 },
  ],
  splitTemplates: [
    { id: 't1', name: 'Partner split 50/30/20', updatedAt: '2026-09-01T10:00:00Z', recipients: [
      { address: DEMO.mia, label: 'Mia Chen', bps: 5000 },
      { address: DEMO.leo, label: 'Leo Martins', bps: 3000 },
      { address: DEMO.ava, label: 'Ava Okafor', bps: 2000 },
    ] },
    { id: 't2', name: 'Equal thirds', updatedAt: '2026-09-12T10:00:00Z', recipients: [
      { address: DEMO.mia, label: 'Mia Chen', bps: 3334 },
      { address: DEMO.leo, label: 'Leo Martins', bps: 3333 },
      { address: DEMO.ava, label: 'Ava Okafor', bps: 3333 },
    ] },
  ],
}

/** Tiny deterministic simulator so demo state, events and transfers always agree. */
export function buildDemoDataset(now = Math.floor(Date.now() / 1000)): Dataset {
  const events: ChainEvent[] = []
  const projects: Project[] = []
  const payments: ScheduledPayment[] = []
  const titles = new Map<string, { title: string | null; projectId: bigint | null }>()
  let block = 1_000
  const ev = (contract: ChainEvent['contract'], name: string, t: number, args: ChainEvent['args']) => {
    events.push({ chainId: 0, contract, name, blockNumber: block++, blockHash: null, txHash: null, logIndex: 0, timestamp: t, args })
  }
  const transfer = (t: number, from: Address, to: Address, amount: bigint) =>
    ev('token', 'Transfer', t, { from, to, value: amount.toString() })

  const create = (o: { payer: Address; payee: Address; name: string; description: string; at: number; review: number; ms: { title: string; amount: bigint; due: number }[] }) => {
    const id = BigInt(projects.length + 1)
    const total = o.ms.reduce((a, m) => a + m.amount, 0n)
    const milestones: Milestone[] = o.ms.map((m, i) => ({ index: i, title: m.title, amount: m.amount, dueDate: m.due, submittedAt: 0, status: 'Pending', everSubmitted: false, rejections: 0, deliveryHash: null }))
    const p: Project = { id, origin: 'demo', payer: o.payer, payee: o.payee, status: 'Draft', reviewPeriod: o.review, createdAt: o.at, total, funded: 0n, released: 0n, refunded: 0n, settlementNonce: 0n, metadataHash: `0x${'d'.repeat(63)}${id}` as Hex, name: o.name, description: o.description, metadataVerified: true, milestones }
    projects.push(p)
    ev('escrow', 'ProjectCreated', o.at, { projectId: id.toString(), payer: o.payer, payee: o.payee, total: total.toString(), milestoneCount: milestones.length, reviewPeriod: o.review, metadataHash: p.metadataHash })
    return p
  }
  const fund = (p: Project, amount: bigint, t: number) => {
    p.funded += amount
    p.status = 'Active'
    transfer(t, p.payer, DEMO.escrow, amount)
    ev('escrow', 'ProjectFunded', t, { projectId: p.id.toString(), from: p.payer, amount: amount.toString(), totalFunded: p.funded.toString() })
  }
  const submit = (p: Project, i: number, t: number) => {
    const m = p.milestones[i]
    m.status = 'Submitted'
    m.submittedAt = t
    m.everSubmitted = true
    m.deliveryHash = `0x${'a'.repeat(62)}${p.id}${i}` as Hex
    ev('escrow', 'DeliverySubmitted', t, { projectId: p.id.toString(), milestoneIndex: i, deliveryHash: m.deliveryHash })
  }
  const reject = (p: Project, i: number, t: number) => {
    const m = p.milestones[i]
    m.status = 'Pending'
    m.submittedAt = 0
    m.rejections++
    ev('escrow', 'DeliveryRejected', t, { projectId: p.id.toString(), milestoneIndex: i, reasonHash: `0x${'b'.repeat(64)}` })
  }
  const approve = (p: Project, i: number, t: number) => {
    const m = p.milestones[i]
    m.status = 'Released'
    p.released += m.amount
    transfer(t, DEMO.escrow, p.payee, m.amount)
    ev('escrow', 'MilestoneReleased', t, { projectId: p.id.toString(), milestoneIndex: i, payee: p.payee, amount: m.amount.toString(), byTimeout: false })
    if (p.milestones.every((x) => x.status === 'Released' || x.status === 'Cancelled')) {
      p.status = 'Completed'
      ev('escrow', 'ProjectCompleted', t, { projectId: p.id.toString() })
    }
  }
  let splitId = 0
  const split = (payer: Address, amount: bigint, rec: [Address, number][], t: number, title: string, projectId: bigint | null) => {
    splitId++
    const ref = `0x${'c'.repeat(62)}${splitId.toString().padStart(2, '0')}` as Hex
    titles.set(ref.toLowerCase(), { title, projectId })
    const shares = previewSplit(amount, rec.map((r) => r[1]))
    ev('splitter', 'SplitExecuted', t, { splitId: String(splitId), payer, amount: amount.toString(), recipientCount: rec.length, refHash: ref })
    rec.forEach(([to, bps], i) => {
      ev('splitter', 'SplitPayment', t, { splitId: String(splitId), recipient: to, bps, amount: shares[i].toString() })
      transfer(t, payer, to, shares[i])
    })
  }
  const schedule = (payer: Address, payee: Address, amount: bigint, at: number, releaseAt: number, title: string, projectId: bigint | null = null) => {
    const id = BigInt(payments.length + 1)
    const sp: ScheduledPayment = { id, origin: 'demo', payer, payee, amount, releaseAt, createdAt: at, status: 'Scheduled', memoHash: `0x${'e'.repeat(63)}${id}` as Hex, title, projectId }
    payments.push(sp)
    transfer(at, payer, DEMO.schedule, amount)
    ev('schedule', 'PaymentScheduled', at, { paymentId: id.toString(), payer, payee, amount: amount.toString(), releaseAt, memoHash: sp.memoHash })
    return sp
  }
  const releasePayment = (sp: ScheduledPayment, t: number) => {
    sp.status = 'Paid'
    transfer(t, DEMO.schedule, sp.payee, sp.amount)
    ev('schedule', 'PaymentReleased', t, { paymentId: sp.id.toString(), payee: sp.payee, amount: sp.amount.toString(), caller: sp.payee })
  }

  // External income so treasury balances make sense.
  transfer(now - 150 * DAY, DEMO.quanta, DEMO.studio, u(3_200))
  transfer(now - 95 * DAY, DEMO.helio, DEMO.studio, u(1_500))

  // Project 1 — the main demo story.
  const helio = create({ payer: DEMO.helio, payee: DEMO.studio, name: 'Helio Brand System', description: 'Brand strategy, visual identity and a production-ready design system for Helio Labs’ developer platform.', at: now - 41 * DAY, review: 5 * DAY, ms: [
    { title: 'Discovery & brand strategy', amount: u(2_000), due: now - 25 * DAY },
    { title: 'Visual identity', amount: u(4_500), due: now + 2 * DAY },
    { title: 'Design system handoff', amount: u(3_500), due: now + 24 * DAY },
  ] })
  fund(helio, u(6_500), now - 40 * DAY)
  submit(helio, 0, now - 27 * DAY)
  approve(helio, 0, now - 26 * DAY)
  split(DEMO.studio, u(2_000), [[DEMO.mia, 5000], [DEMO.leo, 3000], [DEMO.ava, 2000]], now - 25 * DAY, 'Helio M1 · partner split', helio.id)
  fund(helio, u(3_500), now - 12 * DAY)
  submit(helio, 1, now - 9 * DAY)
  reject(helio, 1, now - 7 * DAY)
  submit(helio, 1, now - 2 * DAY)

  // Project 2 — partially funded, one milestone in review expired (payee can release).
  const quanta = create({ payer: DEMO.quanta, payee: DEMO.studio, name: 'Quanta Mobile App UI', description: 'Patient-facing iOS/Android UI kit and 14 core screens.', at: now - 70 * DAY, review: 3 * DAY, ms: [
    { title: 'UX flows & wireframes', amount: u(1_800), due: now - 50 * DAY },
    { title: 'High-fidelity screens', amount: u(3_600), due: now - 6 * DAY },
    { title: 'Prototype & QA support', amount: u(1_600), due: now + 12 * DAY },
  ] })
  fund(quanta, u(5_400), now - 69 * DAY)
  submit(quanta, 0, now - 52 * DAY)
  approve(quanta, 0, now - 49 * DAY)
  split(DEMO.studio, u(1_800), [[DEMO.mia, 3334], [DEMO.leo, 3333], [DEMO.ava, 3333]], now - 48 * DAY, 'Quanta M1 · equal thirds', quanta.id)
  submit(quanta, 1, now - 4 * DAY)

  // Project 3 — draft, awaiting funding.
  create({ payer: DEMO.helio, payee: DEMO.studio, name: 'Helio Docs Site Refresh', description: 'Documentation site redesign. Scoped, not yet funded.', at: now - 1 * DAY, review: 5 * DAY, ms: [
    { title: 'Information architecture', amount: u(1_200), due: now + 20 * DAY },
    { title: 'Templates & components', amount: u(2_800), due: now + 45 * DAY },
  ] })

  // Scheduled payments from the studio treasury (finance lead workflow).
  const p1 = schedule(DEMO.studio, DEMO.leo, u(650), now - 40 * DAY, now - 30 * DAY, 'Illustration contract · Sept')
  releasePayment(p1, now - 29 * DAY)
  schedule(DEMO.studio, DEMO.ava, u(400), now - 10 * DAY, now - 1 * DAY, 'Bookkeeping retainer · Oct')
  schedule(DEMO.studio, DEMO.leo, u(720), now - 3 * DAY, now + 5 * DAY, 'Icon set contract · Nov', 1n)
  schedule(DEMO.studio, DEMO.mia, u(1_000), now - 2 * DAY, now + 19 * DAY, 'Partner draw · Nov')

  // Tooling spend from treasury, categorized via address book.
  transfer(now - 20 * DAY, DEMO.studio, DEMO.tools, u(240))

  // Story steps are written per entity; order the event log chronologically like a real chain.
  events.sort((a, b) => a.timestamp - b.timestamp || a.blockNumber - b.blockNumber)
  events.forEach((e, i) => {
    e.blockNumber = 1_000 + i
  })

  return {
    origin: 'demo',
    chainId: null,
    now,
    projects,
    payments,
    splits: splitsFromEvents(events, titles).map((s) => ({ ...s, origin: 'demo' as const })),
    events: events.filter((e) => e.contract !== 'token'),
    transfers: transfersFromEvents(events),
    coverage: {
      chainId: null,
      contracts: [DEMO.escrow, DEMO.splitter, DEMO.schedule],
      trackedAddresses: demoWorkspace.members.map((m) => m.address),
      fromBlock: null,
      toBlock: null,
      indexedThrough: null,
      headBlock: null,
      fromTime: now - 150 * DAY,
      toTime: now,
      source: 'demo-fixture',
      note: 'Demo fixture generated in the browser. Not on any blockchain.',
    },
  }
}
