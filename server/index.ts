import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { Hono } from 'hono'
import { createPublicClient, http, type PublicClient } from 'viem'
import { arcMainnet, arcTestnet, localAnvil } from '../src/shared/chains'
import { createApp, trackedAddresses } from './app'
import { openDb } from './db'
import { Indexer, loadDeployment, type IndexerConfig } from './indexer'

// Load ./.env when present (real environment variables take precedence over the file).
const envFile = resolve(import.meta.dirname, '../.env')
if (existsSync(envFile)) process.loadEnvFile(envFile)

const env = process.env
const port = Number(env.FLOWLEDGER_API_PORT ?? 8787)
const host = env.FLOWLEDGER_HOST ?? '127.0.0.1'
const list = (v: string | undefined) => (v ?? '').split(',').map((s) => s.trim()).filter(Boolean)
const localRpc = env.LOCAL_RPC_URL ?? 'http://127.0.0.1:8545'
const arcRpc = env.ARC_RPC_URL ?? arcMainnet.rpcUrls.default.http[0]
const arcTestnetRpc = env.ARC_TESTNET_RPC_URL ?? arcTestnet.rpcUrls.default.http[0]
const extraTracked = list(env.FLOWLEDGER_TRACKED_ADDRESSES)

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
const api = createApp({
  db,
  indexers,
  clients,
  allowedDomains,
  version: '0.1.0',
  adminAddresses: list(env.FLOWLEDGER_ADMIN_ADDRESSES),
  trustProxy: env.FLOWLEDGER_TRUST_PROXY === '1',
  secureCookies: env.FLOWLEDGER_SECURE_COOKIES === '1',
})

// Optional single-origin hosting: serve the built web app (`npm run build` → dist/) next to /api, with
// an SPA fallback. Same origin means no CORS and first-party cookies for SIWE sessions.
const app = new Hono()
app.route('/', api)
const staticDir = env.FLOWLEDGER_STATIC_DIR
if (staticDir) {
  const root = resolve(staticDir)
  if (!existsSync(resolve(root, 'index.html'))) throw new Error(`FLOWLEDGER_STATIC_DIR=${staticDir} has no index.html; run npm run build first`)
  app.all('/api/*', (c) => c.json({ error: 'Not found' }, 404)) // unknown API paths must not get the SPA page
  app.use('*', serveStatic({ root }))
  app.get('*', serveStatic({ root, path: 'index.html' }))
}

serve({ fetch: app.fetch, port, hostname: host }, () =>
  console.log(`[api] FlowLedger service on http://${host}:${port}/api${staticDir ? ` (serving ${staticDir})` : ''}`),
)
