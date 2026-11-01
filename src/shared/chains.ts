import { defineChain, type Address, type Chain } from 'viem'

/**
 * Network configuration verified against docs.arc.io on 2026-10-31
 * (see docs/arc-integration.md for sources).
 *
 * Arc's native gas token is USDC with 18 decimals. Application amounts use the USDC ERC-20
 * interface (6 decimals) at ARC_USDC_ERC20. Both views share one underlying balance.
 */
export const ARC_USDC_ERC20: Address = '0x3600000000000000000000000000000000000000'
/** 1 unit of the 6-decimal ERC-20 interface = 10^12 wei of the 18-decimal native balance. */
const NATIVE_PER_USDC_UNIT = 10n ** 12n
/**
 * Arc's minimum base fee is 20 gwei. A transaction whose maxFeePerGas is below it can stay pending
 * indefinitely or fail, so fees are taken from the live estimate and never set below this floor.
 */
export const ARC_MIN_MAX_FEE_PER_GAS = 20_000_000_000n
/**
 * Minimum USDC (6-decimal units) kept back from the "spendable" balance on Arc, where gas is paid from
 * the same USDC balance. The actual reserve grows with the current fee (see gasReserveUsdc).
 */
export const ARC_GAS_RESERVE_USDC = 50_000n
/**
 * Gas budget for the costliest FlowLedger action: an ERC-20 approve plus the main call. Measured with
 * Foundry against the mock token (approve ≈ 47k, createProject ≈ 236k, fund ≈ 132k, schedule ≈ 181k,
 * split ≈ 156k for a few recipients); 1.2M leaves room for a 25-recipient split. Arc's USDC may use
 * different gas, so this is a budget, not a measurement on Arc.
 */
export const ACTION_GAS_BUDGET = 1_200_000n

const usdcNative = { name: 'USDC', symbol: 'USDC', decimals: 18 } as const

export const arcMainnet = defineChain({
  id: 5042,
  name: 'Arc',
  nativeCurrency: usdcNative,
  rpcUrls: { default: { http: ['https://rpc.mainnet.arc.io'] } },
  blockExplorers: { default: { name: 'Arc Explorer', url: 'https://explorer.arc.io' } },
})

export const arcTestnet = defineChain({
  id: 5042002,
  name: 'Arc Testnet',
  nativeCurrency: usdcNative,
  rpcUrls: { default: { http: ['https://rpc.testnet.arc.io'] } },
  blockExplorers: { default: { name: 'Arc Testnet Explorer', url: 'https://explorer.testnet.arc.io' } },
  testnet: true,
})

/** Local anvil. Native token is anvil's default 18-decimal coin; app USDC is MockUSDC (6 decimals). */
export const localAnvil = defineChain({
  id: 31337,
  name: 'Local (anvil)',
  nativeCurrency: { name: 'Local gas', symbol: 'GAS', decimals: 18 },
  rpcUrls: { default: { http: ['http://127.0.0.1:8545'] } },
  testnet: true,
})

export const chainsById: Record<number, Chain> = {
  [arcMainnet.id]: arcMainnet,
  [arcTestnet.id]: arcTestnet,
  [localAnvil.id]: localAnvil,
}

export function isArcChain(chainId: number) {
  return chainId === arcMainnet.id || chainId === arcTestnet.id
}

/** USDC (6 decimals) to keep for gas at `maxFeePerGas` (wei, 18-decimal native USDC), with 50% headroom. */
export function gasReserveUsdc(maxFeePerGas: bigint | null | undefined): bigint {
  if (!maxFeePerGas) return ARC_GAS_RESERVE_USDC
  const native = (ACTION_GAS_BUDGET * maxFeePerGas * 3n) / 2n
  const units = (native + NATIVE_PER_USDC_UNIT - 1n) / NATIVE_PER_USDC_UNIT
  return units > ARC_GAS_RESERVE_USDC ? units : ARC_GAS_RESERVE_USDC
}

/** USDC that can be sent while leaving enough for gas (Arc pays gas from the same USDC balance). */
export function spendableUsdc(balance: bigint, chainId: number, maxFeePerGas?: bigint | null): bigint {
  if (!isArcChain(chainId)) return balance
  const reserve = gasReserveUsdc(maxFeePerGas)
  return balance > reserve ? balance - reserve : 0n
}

export function explorerTxUrl(chainId: number, hash: string): string | null {
  const url = chainsById[chainId]?.blockExplorers?.default.url
  return url ? `${url}/tx/${hash}` : null
}

export function explorerAddressUrl(chainId: number, address: string): string | null {
  const url = chainsById[chainId]?.blockExplorers?.default.url
  return url ? `${url}/address/${address}` : null
}
