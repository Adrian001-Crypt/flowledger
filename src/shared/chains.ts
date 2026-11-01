import { defineChain, type Address, type Chain } from 'viem'

/**
 * Network configuration verified against docs.arc.io on 2026-10-31
 * (see docs/arc-integration.md for sources).
 *
 * Arc's native gas token is USDC with 18 decimals. Application amounts use the USDC ERC-20
 * interface (6 decimals) at ARC_USDC_ERC20. Both views share one underlying balance.
 */
export const ARC_USDC_ERC20: Address = '0x3600000000000000000000000000000000000000'
/**
 * Arc's minimum base fee is 20 gwei. A transaction whose maxFeePerGas is below it can stay pending
 * indefinitely or fail, so fees are taken from the live estimate and never set below this floor.
 */
export const ARC_MIN_MAX_FEE_PER_GAS = 20_000_000_000n
/**
 * USDC (6-decimal units) kept back from "spendable" balance on Arc, where gas is paid from the same
 * USDC balance. 0.05 USDC covers an approve + deposit pair with wide headroom at current fees.
 */
export const ARC_GAS_RESERVE_USDC = 50_000n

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

/** USDC that can be sent while leaving enough for gas (Arc pays gas from the same USDC balance). */
export function spendableUsdc(balance: bigint, chainId: number): bigint {
  if (!isArcChain(chainId)) return balance
  return balance > ARC_GAS_RESERVE_USDC ? balance - ARC_GAS_RESERVE_USDC : 0n
}

export function explorerTxUrl(chainId: number, hash: string): string | null {
  const url = chainsById[chainId]?.blockExplorers?.default.url
  return url ? `${url}/tx/${hash}` : null
}

export function explorerAddressUrl(chainId: number, address: string): string | null {
  const url = chainsById[chainId]?.blockExplorers?.default.url
  return url ? `${url}/address/${address}` : null
}
