import { describe, expect, it } from 'vitest'
import { AmountError, formatUsdc, nativeToUsdcUnits, parsePercentToBps, parseUsdc, previewSplit } from '../amounts'
import { ARC_GAS_RESERVE_USDC, arcMainnet, arcTestnet, gasReserveUsdc, localAnvil, spendableUsdc } from '../chains'

describe('parseUsdc', () => {
  it('parses to 6-decimal integer units without floats', () => {
    expect(parseUsdc('1')).toBe(1_000_000n)
    expect(parseUsdc('1,250.5')).toBe(1_250_500_000n)
    expect(parseUsdc('0.000001')).toBe(1n)
    expect(parseUsdc('0.1')).toBe(100_000n) // 0.1 is not representable in binary floats
    expect(parseUsdc('123456789.123456')).toBe(123_456_789_123_456n)
  })
  it('rejects bad input', () => {
    for (const bad of ['', 'abc', '-1', '1e6', '1.0000001', '0', '1.2.3', ' . ']) expect(() => parseUsdc(bad)).toThrow(AmountError)
    expect(parseUsdc('0', { allowZero: true })).toBe(0n)
  })
})

describe('formatUsdc', () => {
  it('formats exactly, never rounding', () => {
    expect(formatUsdc(1_250_500_000n)).toBe('1,250.50 USDC')
    expect(formatUsdc(1n)).toBe('0.000001 USDC')
    expect(formatUsdc(599_940_000n, { symbol: false })).toBe('599.94')
    expect(formatUsdc(-5_000_000n)).toBe('−5.00 USDC')
    expect(formatUsdc(5_000_000n, { sign: true })).toBe('+5.00 USDC')
  })
  it('round-trips with parseUsdc', () => {
    for (const v of [1n, 10n, 123_456n, 1_000_000_000_001n]) expect(parseUsdc(formatUsdc(v, { symbol: false }))).toBe(v)
  })
})

describe('Arc decimals', () => {
  it('converts 18-decimal native balance to 6-decimal ERC-20 units by truncation', () => {
    expect(nativeToUsdcUnits(1_000_000_000_000_000_000n)).toBe(1_000_000n)
    expect(nativeToUsdcUnits(999_999_999_999n)).toBe(0n) // sub-micro-USDC is not visible via ERC-20
  })
})

describe('splits', () => {
  it('parses percentages into basis points', () => {
    expect(parsePercentToBps('33.33')).toBe(3333)
    expect(parsePercentToBps('50')).toBe(5000)
    expect(() => parsePercentToBps('33.333')).toThrow()
    expect(() => parsePercentToBps('0')).toThrow()
  })
  it('mirrors the contract: floor shares, remainder to first, conserves total', () => {
    expect(previewSplit(100n, [3334, 3333, 3333])).toEqual([34n, 33n, 33n])
    const amount = 1_800_000_000n
    const s = previewSplit(amount, [3334, 3333, 3333])
    expect(s.reduce((a, b) => a + b, 0n)).toBe(amount)
  })
  it('rejects totals other than 100% and zero shares', () => {
    expect(() => previewSplit(1000n, [5000, 4999])).toThrow(/99.99%/)
    expect(() => previewSplit(4n, [5000, 3000, 2000])).toThrow(/too small/)
  })
})

describe('spendableUsdc', () => {
  it('keeps a gas reserve on Arc, where gas is paid from the same USDC balance', () => {
    expect(spendableUsdc(10_000_000n, arcMainnet.id)).toBe(10_000_000n - ARC_GAS_RESERVE_USDC)
    expect(spendableUsdc(10_000_000n, arcTestnet.id)).toBe(10_000_000n - ARC_GAS_RESERVE_USDC)
    expect(spendableUsdc(ARC_GAS_RESERVE_USDC - 1n, arcMainnet.id)).toBe(0n)
  })
  it('does not reserve anything on the local chain', () => {
    expect(spendableUsdc(10_000_000n, localAnvil.id)).toBe(10_000_000n)
  })
})

describe('gasReserveUsdc', () => {
  it('never drops below the 0.05 USDC floor', () => {
    expect(gasReserveUsdc(null)).toBe(ARC_GAS_RESERVE_USDC)
    expect(gasReserveUsdc(20_000_000_000n)).toBe(ARC_GAS_RESERVE_USDC) // 1.2M gas × 20 gwei × 1.5 = 0.036 USDC
  })
  it('grows with the fee: 100 gwei reserves 1.2M gas × 1.5 = 0.18 USDC', () => {
    expect(gasReserveUsdc(100_000_000_000n)).toBe(180_000n)
    expect(spendableUsdc(1_000_000n, arcMainnet.id, 100_000_000_000n)).toBe(820_000n)
  })
})
