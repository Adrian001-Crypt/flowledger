// Checks a deployments/<network>.json record against the chain before anyone relies on it.
// Read-only: no keys, no transactions.
//
//   npx tsx scripts/verify-deployment.ts arc-testnet [rpcUrl]
//
// The expected network comes from the file name, not from the record being checked: arc-mainnet must be
// chain 5042 with Arc's USDC, arc-testnet chain 5042002 with Arc's USDC, local chain 31337.
// Fails if the record or RPC is a different chain, the token is not the expected one or not 6-decimal,
// a contract has no code, its runtime bytecode does not match the local build (immutables masked;
// `npm run deploy:verify` rebuilds first), a contract points at a different token, a deploy
// transaction is missing or did not create that contract, or deployBlock is after a deployment.
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { createPublicClient, erc20Abi, http, type Address, type Hex } from 'viem'
import { ARC_USDC_ERC20, arcMainnet, arcTestnet, chainsById, localAnvil } from '../src/shared/chains'
import { isReady, type Deployment } from '../src/shared/deployments'

const key = process.argv[2]
if (!key) throw new Error('usage: tsx scripts/verify-deployment.ts <local|arc-testnet|arc-mainnet> [rpcUrl]')
const root = resolve(import.meta.dirname, '..')
const file = resolve(root, `deployments/${key}.json`)
if (!existsSync(file)) throw new Error(`${file} not found`)
const dep = JSON.parse(readFileSync(file, 'utf8')) as Deployment
if (!isReady(dep)) throw new Error(`${key}.json is not a complete "deployed" record (status: ${dep.status})`)

const EXPECTED: Record<string, { chainId: number; usdc?: Address }> = {
  'arc-mainnet': { chainId: arcMainnet.id, usdc: ARC_USDC_ERC20 },
  'arc-testnet': { chainId: arcTestnet.id, usdc: ARC_USDC_ERC20 },
  local: { chainId: localAnvil.id }, // MockUSDC, address varies
}
const expected = EXPECTED[key]
if (!expected) throw new Error(`unknown deployment key ${key}`)

const chain = chainsById[dep.chainId]
const rpc = process.argv[3] ?? dep.rpcUrl ?? chain?.rpcUrls.default.http[0]
const client = createPublicClient({ chain, transport: http(rpc) })
const failures: string[] = []
const ok = (msg: string) => console.log(`  ✓ ${msg}`)
const fail = (msg: string) => {
  failures.push(msg)
  console.log(`  ✗ ${msg}`)
}

/** Runtime bytecode with immutable slots zeroed, so a build can be compared with what is on-chain. */
function maskImmutables(code: Hex, refs: Record<string, { start: number; length: number }[]>): string {
  const bytes = code.slice(2).split('')
  for (const list of Object.values(refs)) for (const { start, length } of list) for (let i = start * 2; i < (start + length) * 2; i++) bytes[i] = '0'
  return bytes.join('')
}

console.log(`Verifying deployments/${key}.json against ${rpc}`)
if (dep.chainId === expected.chainId) ok(`record is for chain ${dep.chainId}`)
else fail(`${key}.json says chain ${dep.chainId}; ${key} must be chain ${expected.chainId}`)
if (expected.usdc) {
  if (dep.usdc.toLowerCase() === expected.usdc.toLowerCase()) ok(`USDC is Arc's ${expected.usdc}`)
  else fail(`USDC ${dep.usdc} is not Arc's USDC ${expected.usdc}`)
}
const rpcChain = await client.getChainId()
if (rpcChain === expected.chainId) ok(`RPC chain id ${rpcChain}`)
else fail(`RPC is chain ${rpcChain}, ${key} must be chain ${expected.chainId}`)

const head = await client.getBlockNumber()
if (BigInt(dep.deployBlock) <= head) ok(`deployBlock ${dep.deployBlock} ≤ head ${head}`)
else fail(`deployBlock ${dep.deployBlock} is after the current head ${head}`)

const decimals = await client.readContract({ address: dep.usdc, abi: erc20Abi, functionName: 'decimals' }).catch(() => null)
if (decimals === 6) ok(`USDC ${dep.usdc} has 6 decimals`)
else fail(`USDC ${dep.usdc} decimals = ${decimals ?? 'unreadable'} (expected 6)`)

const tokenAbi = [{ type: 'function', name: 'token', stateMutability: 'view', inputs: [], outputs: [{ type: 'address' }] }] as const
for (const [name, address] of Object.entries(dep.contracts) as [keyof typeof dep.contracts, Address][]) {
  const code = await client.getCode({ address })
  if (!code || code === '0x') {
    fail(`${name} ${address} has no code`)
    continue
  }
  const art = resolve(root, `contracts/out/${name}.sol/${name}.json`)
  if (existsSync(art)) {
    const a = JSON.parse(readFileSync(art, 'utf8'))
    const refs = a.deployedBytecode.immutableReferences ?? {}
    if (maskImmutables(code, refs) === maskImmutables(a.deployedBytecode.object, refs)) ok(`${name} bytecode matches the local build`)
    else fail(`${name} bytecode differs from contracts/out (different source or compiler settings)`)
  } else {
    fail(`${name}: no local build to compare (run npm run contracts:build)`)
  }
  const token = await client.readContract({ address, abi: tokenAbi, functionName: 'token' }).catch(() => null)
  if (token?.toLowerCase() === dep.usdc.toLowerCase()) ok(`${name}.token() = USDC`)
  else fail(`${name}.token() = ${token ?? 'unreadable'}, record says ${dep.usdc}`)

  // Without the creation transaction there is no proof that deployBlock is early enough to index
  // every event, so it is required.
  const txHash: Hex | undefined = dep.deployTxs?.[name]
  if (!txHash) {
    fail(`${name}: no deploy transaction recorded (deployTxs.${name}); cannot prove deployBlock covers its history`)
    continue
  }
  const r = await client.getTransactionReceipt({ hash: txHash }).catch(() => null)
  if (r?.contractAddress?.toLowerCase() === address.toLowerCase()) {
    ok(`${name} created by ${txHash.slice(0, 10)}… in block ${r.blockNumber}`)
    if (r.blockNumber < BigInt(dep.deployBlock)) fail(`${name} was deployed in block ${r.blockNumber}, before deployBlock ${dep.deployBlock}: events would be missed`)
  } else fail(`${name}: deploy tx ${txHash} did not create ${address}`)
}

if (failures.length) {
  console.log(`\n${failures.length} problem(s). Do not use this record until they are fixed.`)
  process.exit(1)
}
console.log('\nRecord verified. After changing it, rebuild and redeploy the web app and restart the service.')
