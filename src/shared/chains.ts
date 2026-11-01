import { defineChain, type Address, type Chain } from 'viem'

/**
 * Network configuration verified against docs.arc.io on 2026-10-31
 * (see docs/arc-integration.md for sources).
 *
 * Arc's native gas token is USDC with 18 decimals. Application amounts use the USDC ERC-20
 * interface (6 decimals) at ARC_USDC_ERC20. Both views share one underlying balance.
 */
export const ARC_USDC_ERC20: Address = '0x3600000000000000000000000000000000000000'
/** Arc mempool silently drops transactions with maxFeePerGas below 20 gwei. */
export const ARC_MIN_MAX_FEE_PER_GAS = 20_000_000_000n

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

export function explorerTxUrl(chainId: number, hash: string): string | null {
  const url = chainsById[chainId]?.blockExplorers?.default.url
  return url ? `${url}/tx/${hash}` : null
}

export function explorerAddressUrl(chainId: number, address: string): string | null {
  const url = chainsById[chainId]?.blockExplorers?.default.url
  return url ? `${url}/address/${address}` : null
}
