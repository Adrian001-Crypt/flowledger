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
