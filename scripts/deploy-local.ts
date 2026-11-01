// Deploys MockUSDC + FlowEscrow/FlowSplitter/FlowSchedule to a local anvil node and records
// deployments/local.json. Mints test USDC to the local demo accounts.
import { CONTRACT_VERSION } from '../src/shared/deployments'
import { ACCOUNTS, artifact, gitCommit, pub, send, wallet, writeDeployment } from './lib'

async function deploy(name: string, args: unknown[] = []) {
  const { abi, bytecode } = artifact(name)
  const hash = await wallet(ACCOUNTS.deployer).deployContract({ abi, bytecode, args })
  const r = await pub.waitForTransactionReceipt({ hash })
  if (!r.contractAddress) throw new Error(`${name} deployment failed`)
  console.log(`${name.padEnd(13)} ${r.contractAddress}  (tx ${hash})`)
  return { address: r.contractAddress, hash, block: Number(r.blockNumber) }
}

const chainId = await pub.getChainId()
if (chainId !== 31337) throw new Error(`Refusing to run: expected local anvil chain 31337, got ${chainId}`)

const usdc = await deploy('MockUSDC')
const escrow = await deploy('FlowEscrow', [usdc.address])
const splitter = await deploy('FlowSplitter', [usdc.address])
const schedule = await deploy('FlowSchedule', [usdc.address])

const mockAbi = artifact('MockUSDC').abi
for (const [name, addr] of Object.entries(ACCOUNTS)) {
  if (name === 'deployer') continue
  await send(ACCOUNTS.deployer, { address: usdc.address, abi: mockAbi, functionName: 'mint', args: [addr, 250_000n * 10n ** 6n] })
}
console.log('Minted 250,000 MockUSDC to client, studio, mia, leo, ava')

writeDeployment('local', {
  network: 'local',
  status: 'deployed',
  chainId,
  rpcUrl: 'http://127.0.0.1:8545',
  usdc: usdc.address,
  contracts: { FlowEscrow: escrow.address, FlowSplitter: splitter.address, FlowSchedule: schedule.address },
  deployBlock: usdc.block,
  deployTxs: { MockUSDC: usdc.hash, FlowEscrow: escrow.hash, FlowSplitter: splitter.hash, FlowSchedule: schedule.hash },
  deployedAt: new Date().toISOString(),
  deployer: ACCOUNTS.deployer,
  gitCommit: gitCommit(),
  contractVersion: CONTRACT_VERSION,
  notes: 'Local anvil deployment with MockUSDC (6 decimals). Addresses are deterministic on a fresh anvil but meaningless elsewhere.',
})
console.log('Wrote deployments/local.json')
