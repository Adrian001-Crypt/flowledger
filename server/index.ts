import { serve } from '@hono/node-server'
import { createPublicClient, http, type PublicClient } from 'viem'
import { arcMainnet, arcTestnet, localAnvil } from '../src/shared/chains'
import { createApp, trackedAddresses } from './app'
import { openDb } from './db'
import { Indexer, loadDeployment, type IndexerConfig } from './indexer'

const env = process.env
const port = Number(env.FLOWLEDGER_API_PORT ?? 8787)
const localRpc = env.LOCAL_RPC_URL ?? 'http://127.0.0.1:8545'
const arcRpc = env.ARC_RPC_URL ?? arcMainnet.rpcUrls.default.http[0]
const arcTestnetRpc = env.ARC_TESTNET_RPC_URL ?? arcTestnet.rpcUrls.default.http[0]
const extraTracked = (env.FLOWLEDGER_TRACKED_ADDRESSES ?? '').split(',').map((s) => s.trim()).filter(Boolean)

const db = openDb()
const clients: Record<number, PublicClient> = {
  [localAnvil.id]: createPublicClient({ chain: localAnvil, transport: http(localRpc) }) as PublicClient,
  [arcMainnet.id]: createPublicClient({ chain: arcMainnet, transport: http(arcRpc) }) as PublicClient,
  [arcTestnet.id]: createPublicClient({ chain: arcTestnet, transport: http(arcTestnetRpc) }) as PublicClient,
}

const configs: IndexerConfig[] = [
  { key: 'local', rpcUrl: localRpc, confirmations: 0, chunk: 2_000, intervalMs: 1_500 },
  // Arc: deterministic finality on inclusion (docs.arc.io), so 0 confirmations is safe; chunk kept moderate for public RPC limits.
  { key: 'arc-mainnet', rpcUrl: arcRpc, confirmations: 0, chunk: 5_000, intervalMs: 4_000 },
  { key: 'arc-testnet', rpcUrl: arcTestnetRpc, confirmations: 0, chunk: 5_000, intervalMs: 4_000 },
]
const enabled = (env.FLOWLEDGER_INDEXERS ?? 'local,arc-mainnet,arc-testnet').split(',')
const indexers: Indexer[] = []
for (const cfg of configs) {
  if (!enabled.includes(cfg.key)) continue
  const dep = loadDeployment(cfg.key)
  if (!dep) {
    console.log(`[indexer] ${cfg.key}: no deployed record in deployments/${cfg.key}.json — skipped`)
    continue
  }
  const ix = new Indexer(db, cfg, dep, () => trackedAddresses(db, extraTracked))
  indexers.push(ix)
  ix.start()
  console.log(`[indexer] ${cfg.key}: chain ${dep.chainId} from block ${dep.deployBlock}`)
}

const allowedDomains = (env.FLOWLEDGER_SIWE_DOMAINS ?? 'localhost:5173,127.0.0.1:5173,localhost:5174,127.0.0.1:5174,localhost:4173,127.0.0.1:4173').split(',').map((s) => s.trim())
const app = createApp({ db, indexers, clients, allowedDomains, version: '0.1.0' })

serve({ fetch: app.fetch, port, hostname: '127.0.0.1' }, () => console.log(`[api] FlowLedger service on http://127.0.0.1:${port}/api`))
