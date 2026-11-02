# FlowLedger

**USDC project escrow, milestone payments, team revenue splits and scheduled payouts for small teams — built for [Arc](https://docs.arc.io).**

> “让小团队通过 USDC 完成项目托管、分阶段付款、团队分账和资金追踪。”

FlowLedger is a hackathon **engineering draft** (not audited, not production-ready). It contains three small Solidity contracts with no admin keys, a React app with Demo / Local / Live modes, and a small Node service for Sign-In-With-Ethereum, workspace metadata and event indexing.

| | |
|---|---|
| Contracts | `FlowEscrow` (milestone escrow + EIP-712 mutual settlement), `FlowSplitter` (non-custodial bps split), `FlowSchedule` (pre-funded, claimable-at-time payouts) |
| Web | Vite + React 19 + TypeScript + Tailwind v4 + wagmi v3 / viem + Radix + Recharts |
| Service | Hono + Node built-in `node:sqlite`: SIWE sessions, workspaces/roles, content-addressed metadata, log indexer |
| Tests | Foundry (unit, fuzz, invariant), Vitest (domain + API), Playwright (Demo pages + UI-driven Local flow), scripted on-chain E2E |

**Arc Studio status:** the code was written locally in Claude Code. It has **not** yet been built, tested or deployed in Arc Studio, and nothing has been deployed to Arc testnet or mainnet. The hackathon requires Arc Studio usage and a mainnet USDC transaction. See [`docs/studio-provenance.md`](docs/studio-provenance.md), [`docs/release-readiness.md`](docs/release-readiness.md) and [`docs/submission-package.md`](docs/submission-package.md).

## Quick start

Requirements: Node ≥ 22.5 (uses `node:sqlite`), [Foundry](https://getfoundry.sh) (`forge`, `anvil`), git.

```bash
npm install
./scripts/setup-contracts.sh        # fetch pinned forge-std
npm run contracts:build && npm run abis
```

### Demo mode (no wallet, no chain)

```bash
npm run dev                          # http://localhost:5173 → choose "Demo"
```

### Local mode (real contracts on anvil)

Three terminals:

```bash
npm run local:chain                  # 1. anvil on :8545 (chain 31337, 1s blocks)
```
```bash
npm run local:up                     # 2. build, deploy MockUSDC + contracts, seed demo story & workspace
npm run server                       #    then start the service/indexer on :8787
```
```bash
npm run dev                          # 3. web on :5173 → choose "Local"
```

In the app, **Connect wallet → Local test accounts** (Client, Studio treasury, Mia, Leo, Ava — anvil’s public unlocked dev accounts) or use a browser wallet pointed at `http://127.0.0.1:8545`. To advance time locally (review timeouts, scheduled payouts):

```bash
cast rpc evm_increaseTime 604800 && cast rpc evm_mine
```

Restart `npm run server` after re-deploying (it reads `deployments/*.json` at start). The service loads `./.env` automatically.

### Live Arc mode

Live mode reads `deployments/arc-mainnet.json` (or `arc-testnet.json` with `VITE_LIVE_NETWORK=arc-testnet`). Both are **pending**: no deployment exists yet, so Live shows “not configured” and never falls back to Demo. Deployment steps: [`docs/arc-integration.md`](docs/arc-integration.md). Check a filled-in record against the chain with `npm run deploy:verify -- arc-mainnet` (rebuilds the contracts, then checks network, Arc USDC address, bytecode and deploy transactions), then rebuild the web app (records are bundled at build time).

For hosting, one Node process can serve both the built app and `/api` from the same origin (`FLOWLEDGER_STATIC_DIR=dist npm run server`, behind an HTTPS reverse proxy). A static-only deployment cannot submit deliveries; see [`docs/submission-checklist.md`](docs/submission-checklist.md).

## Modes

| Mode | Data | Wallet | Notes |
|---|---|---|---|
| **Demo** | Browser-generated sample workspace (Northwind Studio) | none | Clearly labelled; no tx hashes, no explorer links; actions disabled |
| **Local** | anvil + MockUSDC (6 dp) | local test accounts or browser wallet | Real contract calls, time travel, full flow |
| **Live** | Arc network, real USDC | your wallet | Requires a recorded deployment |

## Tests

```bash
npm run contracts:test               # Foundry: 54 tests incl. fuzz + invariants
npm test                             # Vitest: amounts/gas, metadata schemas, tx recovery and cross-tab locking, metrics, API, indexer
npm run local:flow                   # scripted E2E against the local chain (+ indexer check)
npm run e2e                          # Playwright (installed Chrome locally, bundled Chromium in CI; Local tests need chain+service)
npm run lint && npm run typecheck && npm run build
```

Latest results: [`docs/test-results.md`](docs/test-results.md).

## Repository layout

```
contracts/      Foundry project (src/, test/, script/Deploy.s.sol)
src/            Web app (pages/, components/, lib/) and src/shared/ domain code used by web, server and scripts
server/         Hono API: SIWE auth, workspaces, blobs, indexer (node:sqlite)
scripts/        ABI export, local deploy/seed, end-to-end flow
deployments/    Deployment records (local generated; Arc pending)
e2e/            Playwright tests
docs/           Product, architecture, state machines, security, Arc integration, submission
```

The layout mirrors the Arc Studio sandbox convention (Vite app in `src/`, Solidity in `contracts/`) so files can be uploaded with `arc-studio run --file …`.

## Documentation

- [Product](docs/product.md) · [Architecture](docs/architecture.md) · [State machines](docs/contract-state-machines.md) · [Security](docs/security.md)
- [Arc integration](docs/arc-integration.md) · [Arc Studio workflow](docs/arc-studio-workflow.md) · [Submission checklist](docs/submission-checklist.md)
- [Demo script](docs/demo-script.md) · [Test results](docs/test-results.md) · [Handoff](docs/handoff.md)

## License

MIT
