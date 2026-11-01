// Seeds the local chain with the FlowLedger demo story (real transactions) and creates a matching
// workspace in the local service database. Local only.
import { randomUUID } from 'node:crypto'
import { erc20Abi, parseEventLogs } from 'viem'
import { flowEscrowAbi, flowScheduleAbi, flowSplitterAbi } from '../src/shared/abis.generated'
import { canonicalJson, hashJson } from '../src/shared/hash'
import type { Workspace } from '../src/shared/workspace'
import { openDb } from '../server/db'
import { ACCOUNTS, chainNow, loadLocal, pub, send } from './lib'

const dep = loadLocal()
if ((await pub.getChainId()) !== 31337) throw new Error('Local chain only')
const U = 10n ** 6n
const db = openDb()
const blob = (content: unknown) => {
  db.prepare('INSERT OR IGNORE INTO blobs (hash, content, created_at) VALUES (?, ?, ?)').run(hashJson(content).toLowerCase(), canonicalJson(content), new Date().toISOString())
  return hashJson(content)
}

// Workspace (app layer)
const existing = (db.prepare('SELECT data FROM workspaces').all() as { data: string }[]).map((r) => JSON.parse(r.data) as Workspace)
let ws = existing.find((w) => w.name === 'Northwind Studio (local)')
if (!ws) {
  const now = new Date().toISOString()
  ws = {
    id: randomUUID(), name: 'Northwind Studio (local)', description: 'Local-chain copy of the demo workspace. Members are anvil test accounts.', contactEmail: 'finance@northwind.example', createdAt: now,
    members: [
      { address: ACCOUNTS.studio, name: 'Northwind Treasury', role: 'owner', title: 'Studio receiving wallet', addedAt: now },
      { address: ACCOUNTS.mia, name: 'Mia Chen', role: 'owner', title: 'Creative Director', addedAt: now },
      { address: ACCOUNTS.leo, name: 'Leo Martins', role: 'manager', title: 'Product Designer', addedAt: now },
      { address: ACCOUNTS.ava, name: 'Ava Okafor', role: 'manager', title: 'Finance Lead', addedAt: now },
    ],
    addressBook: [
      { address: ACCOUNTS.studio, label: 'Northwind Treasury', kind: 'treasury' },
      { address: ACCOUNTS.mia, label: 'Mia Chen', kind: 'member' },
      { address: ACCOUNTS.leo, label: 'Leo Martins', kind: 'member' },
      { address: ACCOUNTS.ava, label: 'Ava Okafor', kind: 'member' },
      { address: ACCOUNTS.client, label: 'Helio Labs (client)', kind: 'client' },
    ],
    budgets: [],
    splitTemplates: [{ id: randomUUID(), name: 'Partner split 50/30/20', updatedAt: now, recipients: [
      { address: ACCOUNTS.mia, label: 'Mia Chen', bps: 5000 }, { address: ACCOUNTS.leo, label: 'Leo Martins', bps: 3000 }, { address: ACCOUNTS.ava, label: 'Ava Okafor', bps: 2000 },
    ] }],
  }
  db.prepare('INSERT INTO workspaces (id, data, created_at, updated_at) VALUES (?, ?, ?, ?)').run(ws.id, JSON.stringify(ws), now, now)
  console.log(`Created workspace ${ws.name}`)
}

// On-chain story
const now = await chainNow()
const meta = { kind: 'flowledger.project/v1', name: 'Helio Brand System', description: 'Brand strategy, visual identity and a production-ready design system for Helio Labs.', milestones: [{ title: 'Discovery & brand strategy' }, { title: 'Visual identity' }, { title: 'Design system handoff' }], workspaceId: ws.id }
const amounts = [2_000n * U, 4_500n * U, 3_500n * U]
const rc = await send(ACCOUNTS.client, { address: dep.contracts.FlowEscrow, abi: flowEscrowAbi, functionName: 'createProject', args: [ACCOUNTS.studio, blob(meta), amounts, [BigInt(now + 14 * 86400), BigInt(now + 28 * 86400), BigInt(now + 45 * 86400)], 5n * 86400n] })
const pid = parseEventLogs({ abi: flowEscrowAbi, eventName: 'ProjectCreated', logs: rc.logs })[0].args.projectId
await send(ACCOUNTS.client, { address: dep.usdc, abi: erc20Abi, functionName: 'approve', args: [dep.contracts.FlowEscrow, 6_500n * U] })
await send(ACCOUNTS.client, { address: dep.contracts.FlowEscrow, abi: flowEscrowAbi, functionName: 'fund', args: [pid, 6_500n * U] })
const d1 = { kind: 'flowledger.delivery/v1', projectId: pid.toString(), milestoneIndex: 0, note: 'Brand strategy deck, competitor audit and positioning workshop notes.', links: ['https://example.com/helio/strategy'], submittedBy: ACCOUNTS.studio, nonce: 'seed-1' }
await send(ACCOUNTS.studio, { address: dep.contracts.FlowEscrow, abi: flowEscrowAbi, functionName: 'submitDelivery', args: [pid, 0n, blob(d1)] })
await send(ACCOUNTS.client, { address: dep.contracts.FlowEscrow, abi: flowEscrowAbi, functionName: 'approveMilestone', args: [pid, 0n] })
const memo = { kind: 'flowledger.memo/v1', title: 'Helio M1 · partner split', projectId: pid.toString(), category: 'split' }
await send(ACCOUNTS.studio, { address: dep.usdc, abi: erc20Abi, functionName: 'approve', args: [dep.contracts.FlowSplitter, 2_000n * U] })
await send(ACCOUNTS.studio, { address: dep.contracts.FlowSplitter, abi: flowSplitterAbi, functionName: 'split', args: [[ACCOUNTS.mia, ACCOUNTS.leo, ACCOUNTS.ava], [5000, 3000, 2000], 2_000n * U, blob(memo)] })
const d2 = { kind: 'flowledger.delivery/v1', projectId: pid.toString(), milestoneIndex: 1, note: 'Logo suite, colour system and typography. Figma link below.', links: ['https://example.com/helio/identity'], submittedBy: ACCOUNTS.studio, nonce: 'seed-2' }
await send(ACCOUNTS.studio, { address: dep.contracts.FlowEscrow, abi: flowEscrowAbi, functionName: 'submitDelivery', args: [pid, 1n, blob(d2)] })

const draft = { kind: 'flowledger.project/v1', name: 'Helio Docs Site Refresh', description: 'Documentation site redesign. Scoped, not yet funded.', milestones: [{ title: 'Information architecture' }, { title: 'Templates & components' }], workspaceId: ws.id }
await send(ACCOUNTS.client, { address: dep.contracts.FlowEscrow, abi: flowEscrowAbi, functionName: 'createProject', args: [ACCOUNTS.studio, blob(draft), [1_200n * U, 2_800n * U], [BigInt(now + 20 * 86400), BigInt(now + 45 * 86400)], 5n * 86400n] })

const sm = { kind: 'flowledger.memo/v1', title: 'Icon set contract · Nov', projectId: pid.toString(), category: 'scheduled' }
await send(ACCOUNTS.studio, { address: dep.usdc, abi: erc20Abi, functionName: 'approve', args: [dep.contracts.FlowSchedule, 1_720n * U] })
await send(ACCOUNTS.studio, { address: dep.contracts.FlowSchedule, abi: flowScheduleAbi, functionName: 'schedule', args: [ACCOUNTS.leo, 720n * U, BigInt(now + 3 * 86400), blob(sm)] })
const sm2 = { kind: 'flowledger.memo/v1', title: 'Partner draw · Nov', category: 'scheduled' }
await send(ACCOUNTS.studio, { address: dep.contracts.FlowSchedule, abi: flowScheduleAbi, functionName: 'schedule', args: [ACCOUNTS.mia, 1_000n * U, BigInt(now + 19 * 86400), blob(sm2)] })

console.log(`Seeded project #${pid} (funded, M1 released + split, M2 in review), a draft project, and 2 scheduled payments.`)
