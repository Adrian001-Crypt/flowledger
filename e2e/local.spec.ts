import { expect, test, type Page } from '@playwright/test'
import { existsSync, readFileSync } from 'node:fs'
import { encodeFunctionData, erc20Abi, parseUnits, type Hex } from 'viem'

// Requires: anvil on :8545, `npm run local:deploy`, and the service on :8787.
const dep = existsSync('deployments/local.json') ? JSON.parse(readFileSync('deployments/local.json', 'utf8')) : null
const STUDIO = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC'
const CLIENT = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8'

/** Raw JSON-RPC to the local anvil (its dev accounts are unlocked; no keys involved). */
async function rpc<T = unknown>(method: string, params: unknown[] = []): Promise<T> {
  const r = await fetch('http://127.0.0.1:8545', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })
  const j = (await r.json()) as { result?: T; error?: { message: string } }
  if (j.error) throw new Error(`${method}: ${j.error.message}`)
  return j.result as T
}
type PoolTx = { hash: Hex; nonce: Hex; maxFeePerGas: Hex; maxPriorityFeePerGas: Hex; input: Hex; to: Hex }
/** Pending (not yet mined) transactions from one sender. */
async function pendingFrom(addr: string): Promise<PoolTx[]> {
  const pool = await rpc<{ pending: Record<string, Record<string, PoolTx>> }>('txpool_content')
  const key = Object.keys(pool.pending).find((k) => k.toLowerCase() === addr.toLowerCase())
  return key ? Object.values(pool.pending[key]) : []
}
async function projectCount(): Promise<bigint> {
  return BigInt(await rpc<Hex>('eth_call', [{ to: dep.contracts.FlowEscrow, data: '0x36fbad26' }, 'latest']))
}
async function usdcBalance(addr: string): Promise<bigint> {
  return BigInt(await rpc<Hex>('eth_call', [{ to: dep.usdc, data: encodeFunctionData({ abi: erc20Abi, functionName: 'balanceOf', args: [addr as Hex] }) }, 'latest']))
}

async function fillCreateForm(page: Page, name: string) {
  await page.getByLabel('Project name').fill(name)
  await page.getByLabel('Payee (receives milestone payments)').fill(STUDIO)
  for (const [i, v] of ['10', '20', '30'].entries()) await page.locator(`#a${i}`).fill(v)
  await page.getByRole('button', { name: 'Review & create' }).click()
}

async function connectAs(page: Page, role: RegExp) {
  const wallet = page.getByRole('button', { name: /0x[0-9a-fA-F]{4}…/ })
  if (await wallet.isVisible().catch(() => false)) {
    await wallet.click()
    await page.getByRole('menuitem', { name: 'Disconnect' }).click()
  }
  await page.getByRole('button', { name: 'Connect wallet' }).first().click()
  await page.getByRole('button', { name: role }).click()
  await expect(page.getByRole('button', { name: /0x[0-9a-fA-F]{4}…/ })).toBeVisible()
}

async function confirm(page: Page, label: string) {
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: label }).click()
  await expect(dialog.getByText('All steps confirmed on-chain')).toBeVisible({ timeout: 45_000 })
  await dialog.getByRole('button', { name: 'Done' }).click()
}

test.skip(!dep || dep.status !== 'deployed', 'local deployment missing')

test('UI drives create → fund → deliver → approve on the local chain', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('flowledger.mode', 'local'))
  await page.goto('/projects/new')
  await connectAs(page, /Client \(Helio Labs\)/)
  const name = `UI E2E ${Date.now()}`
  await page.getByLabel('Project name').fill(name)
  await page.getByLabel('Payee (receives milestone payments)').fill(STUDIO)
  for (const [i, v] of ['100', '200', '300'].entries()) await page.locator(`#a${i}`).fill(v)
  await page.getByRole('button', { name: 'Review & create' }).click()
  await expect(page.getByRole('dialog')).toContainText('deposit of 600.00 USDC')
  // On confirmation the app navigates straight to the new project.
  await page.getByRole('dialog').getByRole('button', { name: 'Create project' }).click()

  // Redirects to the project with the funding dialog open.
  await expect(page.getByRole('dialog')).toContainText(`Fund escrow · ${name}`, { timeout: 20_000 })
  await confirm(page, 'Approve & deposit')
  await expect(page.getByText('Held in escrow', { exact: true }).first().locator('..')).toContainText('600.00')

  const url = page.url()
  await connectAs(page, /Studio treasury/)
  await page.goto(url)
  await page.getByRole('button', { name: 'Submit delivery' }).first().click()
  await page.getByLabel('Delivery note').fill('Discovery deck delivered')
  await page.getByLabel('Links (one per line)').fill('https://example.com/deck')
  await page.getByRole('button', { name: 'Continue' }).click()
  await confirm(page, 'Submit delivery')
  await expect(page.getByText('Waiting for client review.').first()).toBeVisible({ timeout: 15_000 })

  await connectAs(page, /Client \(Helio Labs\)/)
  await page.goto(url)
  await page.getByRole('button', { name: 'Approve & release' }).first().click()
  await confirm(page, 'Approve & release')
  await expect(page.getByText('Released to payee', { exact: true }).first().locator('..')).toContainText('100.00', { timeout: 15_000 })
})

test('an unconfirmed transaction blocks new sends until it is resolved', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('flowledger.mode', 'local'))
  await page.goto('/projects/new')
  await connectAs(page, /Client \(Helio Labs\)/)
  // A hash this browser "sent" earlier that the chain has never seen (as after a dropped transaction).
  await page.evaluate(() =>
    localStorage.setItem('flowledger.pendingTx.e2e', JSON.stringify({ id: 'e2e', hash: `0x${'ab'.repeat(32)}`, chainId: 31337, account: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', to: '0x0000000000000000000000000000000000000001', functionName: 'split', label: 'Split 50.00 USDC to 2 recipients', action: 'New split', createdAt: Date.now() })),
  )
  await page.reload()
  await expect(page.getByText('A transaction has not confirmed yet').first()).toBeVisible()

  await page.getByLabel('Project name').fill(`Blocked ${Date.now()}`)
  await page.getByLabel('Payee (receives milestone payments)').fill(STUDIO)
  for (const [i, v] of ['10', '20', '30'].entries()) await page.locator(`#a${i}`).fill(v)
  await page.getByRole('button', { name: 'Review & create' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('button', { name: 'Create project' })).toBeDisabled()

  await dialog.getByRole('button', { name: 'Check status' }).click()
  await expect(dialog.getByText('has no record of this hash')).toBeVisible()
  await dialog.getByRole('button', { name: 'Stop blocking: I checked, it was not sent' }).click()
  await expect(dialog.getByRole('button', { name: 'Create project' })).toBeEnabled()
})

test('a mined replacement with different calldata blocks until the user reviews it', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('flowledger.mode', 'local'))
  await page.goto('/projects/new')
  await connectAs(page, /Client \(Helio Labs\)/)
  await page.evaluate(() =>
    localStorage.setItem('flowledger.pendingTx.e2e-replaced', JSON.stringify({ id: 'e2e-replaced', hash: `0x${'ab'.repeat(32)}`, replacedBy: `0x${'cd'.repeat(32)}`, chainId: 31337, account: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', to: '0x0000000000000000000000000000000000000001', functionName: 'split', label: 'Split 50.00 USDC to 2 recipients', action: 'New split', createdAt: Date.now() })),
  )
  await page.reload()
  const panel = page.getByText('A transaction has not confirmed yet').first().locator('..')
  await expect(panel).toContainText('replacement was mined')
  await expect(panel.getByRole('button', { name: 'Check status' })).toHaveCount(0)
  await panel.getByRole('button', { name: 'Stop blocking: I reviewed the replacement' }).click()
  await expect(page.getByText('A transaction has not confirmed yet')).toHaveCount(0)
})

test.describe('with block production paused (real browser, native Web Locks and localStorage, local test signer)', () => {
  // Pausing mining keeps a sent transaction pending, so the test controls exactly when it is mined.
  test.beforeEach(async () => {
    await rpc('evm_setIntervalMining', [0])
  })
  test.afterEach(async () => {
    await rpc('evm_setIntervalMining', [1])
    await rpc('evm_mine')
  })

  test('a real replacement with different calldata: review, dismiss, check again: no Retry, no success, no resend', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('flowledger.mode', 'local'))
    await page.goto('/projects/new')
    await connectAs(page, /Client \(Helio Labs\)/)
    const before = await projectCount()
    const studioBefore = await usdcBalance(STUDIO)
    await fillCreateForm(page, `Replaced ${Date.now()}`)
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: 'Create project' }).click()
    await expect(dialog.getByText('Submitted · waiting for confirmation…')).toBeVisible({ timeout: 15_000 })

    // Replace the pending createProject with a different call from the same account and nonce:
    // a 1 USDC transfer to the studio (it pays, but is not the call FlowLedger sent).
    await expect.poll(async () => (await pendingFrom(CLIENT)).length).toBe(1)
    const [orig] = await pendingFrom(CLIENT)
    expect(orig.to.toLowerCase()).toBe(dep.contracts.FlowEscrow.toLowerCase())
    await rpc('eth_sendTransaction', [{
      from: CLIENT, to: dep.usdc, nonce: orig.nonce, gas: '0x30000',
      data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [STUDIO, parseUnits('1', 6)] }),
      maxFeePerGas: `0x${(BigInt(orig.maxFeePerGas) * 3n).toString(16)}`,
      maxPriorityFeePerGas: `0x${(BigInt(orig.maxPriorityFeePerGas) * 3n + 1n).toString(16)}`,
    }])
    await rpc('evm_mine')

    await expect(dialog.getByText('Replaced by a different transaction', { exact: true })).toBeVisible({ timeout: 30_000 })
    await expect(dialog.getByText('Replacement (mined):')).toBeVisible()
    await expect(dialog.getByRole('button', { name: /Retry|Continue/ })).toHaveCount(0)
    expect(await projectCount()).toBe(before) // the original call never ran
    expect(await usdcBalance(STUDIO)).toBe(studioBefore + parseUnits('1', 6)) // the replacement did pay

    // Checking again cannot settle it while the record is there.
    await dialog.getByRole('button', { name: 'Check status again' }).click()
    await expect(dialog.getByText('Replaced by a different transaction', { exact: true })).toBeVisible()

    // The user reviews and stops the block, then checks again in the same dialog.
    await dialog.getByRole('button', { name: 'Stop blocking: I reviewed the replacement' }).click()
    await dialog.getByRole('button', { name: 'Check status again' }).click()
    await expect(dialog.getByText('Closed after review')).toBeVisible()
    await expect(dialog.getByText('Replaced by a different transaction · outcome not determined')).toBeVisible()
    await expect(dialog.getByRole('button', { name: /Retry|Continue|Create project|Done/ })).toHaveCount(0)
    await expect(page).toHaveURL(/\/projects\/new$/) // onSuccess (navigate to the project) never ran
    expect(await pendingFrom(CLIENT)).toHaveLength(0)

    // Closing and starting over is a new action: a fresh summary, and nothing is sent until it is confirmed.
    await dialog.getByText('Close', { exact: true }).click()
    await page.getByRole('button', { name: 'Review & create' }).click()
    await expect(page.getByRole('dialog')).toContainText('deposit of 60.00 USDC')
    await expect(page.getByRole('dialog').getByRole('button', { name: 'Create project' })).toBeEnabled()
    expect(await pendingFrom(CLIENT)).toHaveLength(0)
    expect(await projectCount()).toBe(before)
  })

  test('two pages confirming at the same moment send only one transaction, and a reload keeps the block', async ({ context }) => {
    await context.addInitScript(() => localStorage.setItem('flowledger.mode', 'local'))
    const a = await context.newPage()
    const b = await context.newPage()
    for (const p of [a, b]) {
      await p.goto('/projects/new')
      await connectAs(p, /Client \(Helio Labs\)/)
      await fillCreateForm(p, `Two pages ${Date.now()}`)
      await expect(p.getByRole('dialog').getByRole('button', { name: 'Create project' })).toBeEnabled()
    }
    // Click both buttons from page scripts at the same moment (no Playwright actionability waits).
    // (A string, because the e2e TypeScript config has no DOM types.)
    const clickCreate = `[...document.querySelectorAll('[role=dialog] button')].find((x) => x.textContent === 'Create project')?.dispatchEvent(new MouseEvent('click', { bubbles: true }))`
    await Promise.all([a.evaluate(clickCreate), b.evaluate(clickCreate)])
    await expect.poll(async () => (await pendingFrom(CLIENT)).length).toBe(1)
    // The page that lost was refused by the cross-tab lock, by the stored pending record, or (if the
    // record arrived first) its button was already disabled. Either way it never reached the signer.
    const refused = async (p: Page) =>
      /Another FlowLedger window is already sending|still unconfirmed/.test(await p.getByRole('dialog').innerText()) ||
      (await p.getByRole('dialog').getByRole('button', { name: 'Create project' }).isDisabled().catch(() => false))
    await expect.poll(async () => ((await refused(a)) || (await refused(b)) ? 'refused' : 'waiting')).toBe('refused')
    await a.waitForTimeout(1_500)
    expect(await pendingFrom(CLIENT)).toHaveLength(1)

    // Reload both pages while the transaction is still pending: the lock is gone, the record is not.
    for (const p of [a, b]) await p.reload()
    await expect(b.getByText('A transaction has not confirmed yet').first()).toBeVisible()
    await fillCreateForm(b, `After reload ${Date.now()}`)
    await expect(b.getByRole('dialog').getByRole('button', { name: 'Create project' })).toBeDisabled()
    expect(await pendingFrom(CLIENT)).toHaveLength(1)

    // Once it is mined, checking its status clears the record.
    await rpc('evm_mine')
    await b.getByRole('dialog').getByRole('button', { name: 'Check status' }).click()
    await expect(b.getByRole('dialog').getByRole('button', { name: 'Create project' })).toBeEnabled({ timeout: 15_000 })
  })
})
