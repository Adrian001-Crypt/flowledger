import { expect, test, type Page } from '@playwright/test'
import { existsSync, readFileSync } from 'node:fs'

// Requires: anvil on :8545, `npm run local:deploy`, and the service on :8787.
const dep = existsSync('deployments/local.json') ? JSON.parse(readFileSync('deployments/local.json', 'utf8')) : null
const STUDIO = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC'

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
