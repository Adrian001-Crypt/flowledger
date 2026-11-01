import { expect, test } from '@playwright/test'

const pages: [string, RegExp][] = [
  ['/dashboard', /Dashboard/],
  ['/projects', /Projects/],
  ['/projects/1', /Helio Brand System/],
  ['/projects/new', /New project/],
  ['/splits', /Split payments/],
  ['/splits/new', /New split/],
  ['/schedules', /Scheduled payments/],
  ['/schedules/new', /Schedule a payment/],
  ['/treasury', /Treasury/],
  ['/activity', /Activity/],
  ['/settings', /Settings & help/],
]

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('flowledger.mode', 'demo'))
})

test('landing offers the three modes', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Project escrow')
  for (const m of ['Demo', 'Local', 'Live']) await expect(page.getByRole('button', { name: new RegExp(`^${m}`) })).toBeVisible()
})

for (const [path, heading] of pages) {
  test(`demo page ${path} renders with demo labelling and no fake proofs`, async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto(path)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(heading)
    await expect(page.getByText('Demo data').first()).toBeVisible()
    // Demo must never render explorer links (no fabricated on-chain proof).
    expect(await page.locator('a[href*="explorer"]').count()).toBe(0)
    expect(errors).toEqual([])
  })
}

test('split preview enforces 100% and shows remainder handling', async ({ page }) => {
  await page.goto('/splits/new')
  await page.getByLabel('Total to distribute').fill('100.000001')
  await expect(page.getByText('Total share:')).toContainText('100%')
  await page.getByLabel('Share %').first().fill('40')
  await expect(page.getByText(/Under by 10%/)).toBeVisible()
  await page.getByLabel('Share %').first().fill('50')
  await expect(page.getByText('Rounding remainder → recipient 1')).toBeVisible()
})

test('demo actions are read-only', async ({ page }) => {
  await page.goto('/projects/new')
  await expect(page.getByText('Demo mode is read-only', { exact: false }).first()).toBeVisible()
})

test('mobile navigation works', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto('/dashboard')
  await page.getByRole('button', { name: 'Open menu' }).click()
  await page.getByRole('link', { name: 'Treasury', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Treasury')
})

test('a remembered local test signer does not reconnect outside Local mode', async ({ page }) => {
  for (const mode of ['demo', 'live']) {
    await page.addInitScript((m) => {
      localStorage.setItem('flowledger.mode', m)
      localStorage.setItem('flowledger.localSigner', 'local-0')
    }, mode)
    await page.goto('/dashboard')
    await expect(page.getByRole('button', { name: mode === 'demo' ? 'Demo · no wallet' : 'Connect wallet' }).first()).toBeVisible()
    await expect(page.getByText('0x7099', { exact: false })).toHaveCount(0)
  }
})
