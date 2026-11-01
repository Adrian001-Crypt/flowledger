/**
 * Money helpers. All asset math uses bigint in smallest units; never floats.
 * USDC ERC-20 interface: 6 decimals. Arc native USDC: 18 decimals (same balance).
 */
export const USDC_DECIMALS = 6
export const USDC_UNIT = 10n ** 6n
export const NATIVE_TO_ERC20_FACTOR = 10n ** 12n
export const TOTAL_BPS = 10_000

export class AmountError extends Error {}

/** Parse a user-entered USDC amount ("1,250.50") into 6-decimal units. Throws AmountError. */
export function parseUsdc(input: string, { allowZero = false } = {}): bigint {
  const s = input.trim().replace(/,/g, '')
  if (s === '') throw new AmountError('Enter an amount')
  if (!/^\d+(\.\d+)?$/.test(s)) throw new AmountError('Use digits and an optional decimal point')
  const [whole, frac = ''] = s.split('.')
  if (frac.length > USDC_DECIMALS) throw new AmountError('USDC supports at most 6 decimal places')
  if (whole.length > 15) throw new AmountError('Amount is too large')
  const v = BigInt(whole) * USDC_UNIT + BigInt(frac.padEnd(USDC_DECIMALS, '0'))
  if (!allowZero && v === 0n) throw new AmountError('Amount must be greater than zero')
  return v
}

export function tryParseUsdc(input: string): bigint | null {
  try {
    return parseUsdc(input)
  } catch {
    return null
  }
}

/** Format 6-decimal units exactly: at least 2 decimals, up to 6 when needed. Never rounds. */
export function formatUsdc(units: bigint, { symbol = true, sign = false } = {}): string {
  const neg = units < 0n
  const abs = neg ? -units : units
  const whole = abs / USDC_UNIT
  const frac = (abs % USDC_UNIT).toString().padStart(USDC_DECIMALS, '0').replace(/0+$/, '').padEnd(2, '0')
  const wholeStr = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  const prefix = neg ? '−' : sign && units > 0n ? '+' : ''
  return `${prefix}${wholeStr}.${frac}${symbol ? ' USDC' : ''}`
}

/** Compact form for charts and tiles: 12.4K, 1.2M. */
export function formatUsdcCompact(units: bigint): string {
  const n = Number(units / 10_000n) / 100
  if (Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`
  if (Math.abs(n) >= 10_000) return `${(n / 1_000).toFixed(1)}K`
  return n.toLocaleString('en-US', { maximumFractionDigits: 2, minimumFractionDigits: 0 })
}

/** Arc native balance (18 decimals) to USDC ERC-20 units (6 decimals), truncating. */
export function nativeToUsdcUnits(native: bigint): bigint {
  return native / NATIVE_TO_ERC20_FACTOR
}

export function bpsToPercent(bps: number): string {
  return `${(bps / 100).toFixed(bps % 100 === 0 ? 0 : 2)}%`
}

/** Parse "33.33" (%) into basis points; max 2 decimals. */
export function parsePercentToBps(input: string): number {
  const s = input.trim()
  if (!/^\d+(\.\d{1,2})?$/.test(s)) throw new AmountError('Use a percentage with up to 2 decimals')
  const [w, f = ''] = s.split('.')
  const bps = Number(w) * 100 + Number(f.padEnd(2, '0'))
  if (bps <= 0 || bps > TOTAL_BPS) throw new AmountError('Share must be between 0.01% and 100%')
  return bps
}

/**
 * Mirror of FlowSplitter.previewSplit: floor shares, remainder to the first recipient.
 * Throws with the same rules the contract enforces.
 */
export function previewSplit(amount: bigint, bps: number[]): bigint[] {
  if (bps.length === 0 || bps.length > 25) throw new AmountError('Use 1 to 25 recipients')
  if (amount <= 0n) throw new AmountError('Amount must be greater than zero')
  const sum = bps.reduce((a, b) => a + b, 0)
  if (sum !== TOTAL_BPS) throw new AmountError(`Shares add up to ${bpsToPercent(sum)}, not 100%`)
  const shares = bps.map((b) => {
    if (b <= 0) throw new AmountError('Every share must be greater than zero')
    return (amount * BigInt(b)) / BigInt(TOTAL_BPS)
  })
  if (shares.some((s) => s === 0n)) throw new AmountError('Amount too small: a recipient would receive 0')
  const paid = shares.reduce((a, b) => a + b, 0n)
  shares[0] += amount - paid
  return shares
}

export function sum(values: bigint[]): bigint {
  return values.reduce((a, b) => a + b, 0n)
}
