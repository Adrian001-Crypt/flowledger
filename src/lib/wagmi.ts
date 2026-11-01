import { createConfig, http, type CreateConnectorFn } from 'wagmi'
import { injected, mock } from 'wagmi/connectors'
import type { Address } from 'viem'
import { arcMainnet, arcTestnet, localAnvil } from '../shared/chains'
import { storedMode } from './deployments'

/**
 * Anvil's well-known unlocked dev accounts (public test mnemonic). Used ONLY in Local mode so the
 * full flow can be exercised without a browser wallet. They hold no value on any real network,
 * and the Local signer is hidden in Demo/Live mode.
 */
export const LOCAL_ACCOUNTS: { role: string; address: Address }[] = [
  { role: 'Client (Helio Labs)', address: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' },
  { role: 'Studio treasury', address: '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC' },
  { role: 'Mia · partner', address: '0x90F79bf6EB2c4f870365E785982E1f101E93b906' },
  { role: 'Leo · designer', address: '0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65' },
  { role: 'Ava · finance lead', address: '0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc' },
]

const LOCAL_SIGNER_KEY = 'flowledger.localSigner'

export function isLocalConnector(c: { id: string } | undefined | null): boolean {
  return !!c && c.id.startsWith('local-')
}

function localSigner(index: number): CreateConnectorFn {
  const acct = LOCAL_ACCOUNTS[index]
  const id = `local-${index}`
  const base = mock({ accounts: [acct.address], features: { reconnect: true } })
  return (config) => {
    const c = base(config)
    // The mock connector keeps "connected" in memory only; remember the chosen signer so a reload reconnects.
    return {
      ...c,
      id,
      name: `Local · ${acct.role}`,
      async connect(params) {
        // Local test accounts only exist on anvil; never let a reconnect default them to another chain.
        if (storedMode() !== 'local') throw new Error('Local test accounts are only available in Local mode.')
        const r = await c.connect({ ...params, chainId: localAnvil.id })
        try {
          localStorage.setItem(LOCAL_SIGNER_KEY, id)
        } catch {
          /* storage unavailable */
        }
        return r
      },
      async disconnect() {
        try {
          if (localStorage.getItem(LOCAL_SIGNER_KEY) === id) localStorage.removeItem(LOCAL_SIGNER_KEY)
        } catch {
          /* storage unavailable */
        }
        return c.disconnect()
      },
      async switchChain(params) {
        if (params.chainId !== localAnvil.id) throw new Error('Local test accounts can only be used on the local chain.')
        return c.switchChain!(params)
      },
      async isAuthorized() {
        try {
          // Reconnect on reload only while the app is in Local mode.
          return storedMode() === 'local' && localStorage.getItem(LOCAL_SIGNER_KEY) === id
        } catch {
          return false
        }
      },
    } as typeof c
  }
}

const localRpc = import.meta.env.VITE_LOCAL_RPC_URL || 'http://127.0.0.1:8545'
const arcRpc = import.meta.env.VITE_ARC_RPC_URL || arcMainnet.rpcUrls.default.http[0]
const arcTestnetRpc = import.meta.env.VITE_ARC_TESTNET_RPC_URL || arcTestnet.rpcUrls.default.http[0]

export const wagmiConfig = createConfig({
  chains: [arcMainnet, arcTestnet, localAnvil],
  connectors: [injected(), ...LOCAL_ACCOUNTS.map((_, i) => localSigner(i))],
  transports: {
    [arcMainnet.id]: http(arcRpc, { batch: true }),
    [arcTestnet.id]: http(arcTestnetRpc, { batch: true }),
    [localAnvil.id]: http(localRpc, { batch: true }),
  },
})

export type AppChainId = (typeof wagmiConfig)['chains'][number]['id']

declare module 'wagmi' {
  interface Register {
    config: typeof wagmiConfig
  }
}
