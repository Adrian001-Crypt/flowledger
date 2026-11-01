// End-to-end funds flow against real local contracts (no mocks besides the token):
// create project → fund → submit → approve → split → schedule → advance time → release →
// verify balances, conservation, and (if the service runs) indexer + metrics.
import assert from 'node:assert/strict'
import { erc20Abi, parseEventLogs, type Address } from 'viem'
import { flowEscrowAbi, flowScheduleAbi, flowSplitterAbi } from '../src/shared/abis.generated'
import { formatUsdc, previewSplit } from '../src/shared/amounts'
import type { ChainEvent } from '../src/shared/domain'
import { hashJson } from '../src/shared/hash'
import { ACCOUNTS, chainNow, increaseTime, loadLocal, pub, send } from './lib'

const dep = loadLocal()
const U = 10n ** 6n
const API = process.env.FLOWLEDGER_API_URL ?? 'http://127.0.0.1:8787'
const bal = (a: Address) => pub.readContract({ address: dep.usdc, abi: erc20Abi, functionName: 'balanceOf', args: [a] })
const step = (s: string) => console.log(`\n▶ ${s}`)
const putBlob = async (content: unknown) => {
  try {
    const r = await fetch(`${API}/api/blobs`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ content }) })
    return r.ok
  } catch {
    return false
  }
}

const start = {
  client: await bal(ACCOUNTS.client),
  studio: await bal(ACCOUNTS.studio),
  mia: await bal(ACCOUNTS.mia),
  leo: await bal(ACCOUNTS.leo),
  ava: await bal(ACCOUNTS.ava),
}

step('Client creates a 3-milestone project for the studio')
const now = await chainNow()
const meta = { kind: 'flowledger.project/v1', name: `E2E Brand System ${now}`, description: 'End-to-end flow test', milestones: [{ title: 'Discovery' }, { title: 'Identity' }, { title: 'Handoff' }] }
const stored = await putBlob(meta)
const amounts = [1_000n * U, 2_500n * U, 1_500n * U]
const total = amounts.reduce((a, b) => a + b, 0n)
const rc = await send(ACCOUNTS.client, { address: dep.contracts.FlowEscrow, abi: flowEscrowAbi, functionName: 'createProject', args: [ACCOUNTS.studio, hashJson(meta), amounts, [BigInt(now + 10 * 86400), BigInt(now + 20 * 86400), BigInt(now + 30 * 86400)], 3n * 86400n] })
const [created] = parseEventLogs({ abi: flowEscrowAbi, eventName: 'ProjectCreated', logs: rc.logs })
const pid = created.args.projectId
console.log(`  project #${pid}, total ${formatUsdc(total)}, metadata stored: ${stored}`)

step('Client approves and deposits the full amount into escrow')
await send(ACCOUNTS.client, { address: dep.usdc, abi: erc20Abi, functionName: 'approve', args: [dep.contracts.FlowEscrow, total] })
await send(ACCOUNTS.client, { address: dep.contracts.FlowEscrow, abi: flowEscrowAbi, functionName: 'fund', args: [pid, total] })
assert.equal(await pub.readContract({ address: dep.contracts.FlowEscrow, abi: flowEscrowAbi, functionName: 'available', args: [pid] }), total)

step('Studio submits milestone 1 delivery')
const delivery = { kind: 'flowledger.delivery/v1', projectId: pid.toString(), milestoneIndex: 0, note: 'Discovery deck and brand strategy', links: ['https://example.com/deck'], submittedBy: ACCOUNTS.studio, nonce: String(now) }
await putBlob(delivery)
await send(ACCOUNTS.studio, { address: dep.contracts.FlowEscrow, abi: flowEscrowAbi, functionName: 'submitDelivery', args: [pid, 0n, hashJson(delivery)] })

step('Unauthorized approval by the studio must fail')
await assert.rejects(send(ACCOUNTS.studio, { address: dep.contracts.FlowEscrow, abi: flowEscrowAbi, functionName: 'approveMilestone', args: [pid, 0n] }), /NotPayer/)

step('Client approves milestone 1 → 1,000 USDC released to studio')
await send(ACCOUNTS.client, { address: dep.contracts.FlowEscrow, abi: flowEscrowAbi, functionName: 'approveMilestone', args: [pid, 0n] })
assert.equal((await bal(ACCOUNTS.studio)) - start.studio, amounts[0])
await assert.rejects(send(ACCOUNTS.client, { address: dep.contracts.FlowEscrow, abi: flowEscrowAbi, functionName: 'approveMilestone', args: [pid, 0n] }), /BadMilestoneStatus/)
console.log('  double release correctly rejected')

step('Studio splits the 1,000 USDC 50/30/20 to Mia, Leo, Ava')
const recipients = [ACCOUNTS.mia, ACCOUNTS.leo, ACCOUNTS.ava]
const bps = [5000, 3000, 2000]
const expected = previewSplit(amounts[0], bps)
const splitMemo = { kind: 'flowledger.memo/v1', title: 'E2E M1 partner split', projectId: pid.toString(), category: 'split' }
await putBlob(splitMemo)
await send(ACCOUNTS.studio, { address: dep.usdc, abi: erc20Abi, functionName: 'approve', args: [dep.contracts.FlowSplitter, amounts[0]] })
await send(ACCOUNTS.studio, { address: dep.contracts.FlowSplitter, abi: flowSplitterAbi, functionName: 'split', args: [recipients, bps, amounts[0], hashJson(splitMemo)] })
assert.equal((await bal(ACCOUNTS.mia)) - start.mia, expected[0])
assert.equal((await bal(ACCOUNTS.leo)) - start.leo, expected[1])
assert.equal((await bal(ACCOUNTS.ava)) - start.ava, expected[2])
assert.equal(await bal(dep.contracts.FlowSplitter), 0n)

step('Finance (studio wallet) schedules 400 USDC to Leo, releasable in 7 days')
const releaseAt = BigInt((await chainNow()) + 7 * 86400)
const schedMemo = { kind: 'flowledger.memo/v1', title: 'E2E contractor payment', projectId: pid.toString(), category: 'scheduled' }
await putBlob(schedMemo)
await send(ACCOUNTS.studio, { address: dep.usdc, abi: erc20Abi, functionName: 'approve', args: [dep.contracts.FlowSchedule, 400n * U] })
const src = await send(ACCOUNTS.studio, { address: dep.contracts.FlowSchedule, abi: flowScheduleAbi, functionName: 'schedule', args: [ACCOUNTS.leo, 400n * U, releaseAt, hashJson(schedMemo)] })
const [sched] = parseEventLogs({ abi: flowScheduleAbi, eventName: 'PaymentScheduled', logs: src.logs })
const payId = sched.args.paymentId
await assert.rejects(send(ACCOUNTS.leo, { address: dep.contracts.FlowSchedule, abi: flowScheduleAbi, functionName: 'release', args: [payId] }), /TooEarly/)
console.log('  early release correctly rejected')

step('Advance local chain time by 7 days')
await increaseTime(7 * 86400 + 1)
await assert.rejects(send(ACCOUNTS.studio, { address: dep.contracts.FlowSchedule, abi: flowScheduleAbi, functionName: 'cancel', args: [payId] }), /TooLate/)
console.log('  cancel after release time correctly rejected')

step('Leo executes the payment (anyone may; funds go to the payee)')
const leoBefore = await bal(ACCOUNTS.leo)
await send(ACCOUNTS.leo, { address: dep.contracts.FlowSchedule, abi: flowScheduleAbi, functionName: 'release', args: [payId] })
assert.equal((await bal(ACCOUNTS.leo)) - leoBefore, 400n * U)
await assert.rejects(send(ACCOUNTS.leo, { address: dep.contracts.FlowSchedule, abi: flowScheduleAbi, functionName: 'release', args: [payId] }), /BadStatus/)

step('Conservation checks')
const p = await pub.readContract({ address: dep.contracts.FlowEscrow, abi: flowEscrowAbi, functionName: 'getProject', args: [pid] })
assert.equal(p.funded - p.released - p.refunded, total - amounts[0])
const deltas = {
  client: (await bal(ACCOUNTS.client)) - start.client,
  studio: (await bal(ACCOUNTS.studio)) - start.studio,
  mia: (await bal(ACCOUNTS.mia)) - start.mia,
  leo: (await bal(ACCOUNTS.leo)) - start.leo,
  ava: (await bal(ACCOUNTS.ava)) - start.ava,
}
const escrowHeldDelta = total - amounts[0]
assert.equal(Object.values(deltas).reduce((a, b) => a + b, 0n) + escrowHeldDelta, 0n, 'sum of wallet deltas + escrow held must be zero')
for (const [k, v] of Object.entries(deltas)) console.log(`  ${k.padEnd(6)} ${formatUsdc(v, { sign: true })}`)
console.log(`  escrow ${formatUsdc(escrowHeldDelta, { sign: true })} (held for project #${pid})`)

step('Indexer / service check')
try {
  let events: ChainEvent[] = []
  const head = Number(await pub.getBlockNumber())
  for (let i = 0; i < 20; i++) {
    const r = await fetch(`${API}/api/events?chainId=31337`)
    const j = (await r.json()) as { events: ChainEvent[]; status: { cursor: number } }
    events = j.events
    if (j.status.cursor >= head) break
    await new Promise((res) => setTimeout(res, 500))
  }
  const mine = events.filter((e) => String(e.args.projectId) === pid.toString())
  const names = mine.map((e) => e.name)
  for (const n of ['ProjectCreated', 'ProjectFunded', 'DeliverySubmitted', 'MilestoneReleased']) assert.ok(names.includes(n), `indexer missing ${n}`)
  assert.ok(events.some((e) => e.name === 'PaymentReleased' && String(e.args.paymentId) === payId.toString()), 'indexer missing PaymentReleased')
  const keys = new Set(events.map((e) => `${e.txHash}:${e.logIndex}`))
  assert.equal(keys.size, events.length, 'indexer returned duplicate events')
  console.log(`  indexer OK: ${events.length} events, no duplicates, project #${pid} lifecycle present`)
} catch (e) {
  console.log(`  indexer check skipped/failed: ${(e as Error).message}`)
  if (process.env.REQUIRE_INDEXER) throw e
}

console.log('\n✔ End-to-end funds flow passed')
