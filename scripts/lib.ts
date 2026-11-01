// Shared helpers for local scripts. Uses anvil's unlocked dev accounts via eth_sendTransaction —
// no private keys are embedded or read.
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { execSync } from 'node:child_process'
import { createPublicClient, createWalletClient, http, type Abi, type Address, type Hex } from 'viem'
import { localAnvil } from '../src/shared/chains'
import type { Deployment, ReadyDeployment } from '../src/shared/deployments'

export const root = resolve(import.meta.dirname, '..')
export const RPC = process.env.LOCAL_RPC_URL ?? 'http://127.0.0.1:8545'
export const pub = createPublicClient({ chain: localAnvil, transport: http(RPC) })
export const wallet = (account: Address) => createWalletClient({ chain: localAnvil, transport: http(RPC), account })

export const ACCOUNTS = {
  deployer: '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266',
  client: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
  studio: '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC',
  mia: '0x90F79bf6EB2c4f870365E785982E1f101E93b906',
  leo: '0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65',
  ava: '0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc',
} as const satisfies Record<string, Address>

export function artifact(name: string): { abi: Abi; bytecode: Hex } {
  const file = resolve(root, `contracts/out/${name}.sol/${name}.json`)
  if (!existsSync(file)) throw new Error(`Missing ${file}. Run: cd contracts && forge build`)
  const a = JSON.parse(readFileSync(file, 'utf8'))
  return { abi: a.abi, bytecode: a.bytecode.object }
}

export function loadLocal(): ReadyDeployment {
  const d = JSON.parse(readFileSync(resolve(root, 'deployments/local.json'), 'utf8')) as Deployment
  if (d.status !== 'deployed') throw new Error('deployments/local.json is not deployed; run npm run local:deploy')
  return d as ReadyDeployment
}

export function writeDeployment(name: string, d: Deployment) {
  writeFileSync(resolve(root, `deployments/${name}.json`), JSON.stringify(d, null, 2) + '\n')
}

export function gitCommit(): string | null {
  try {
    return execSync('git rev-parse --short HEAD', { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()
  } catch {
    return null
  }
}

export async function send(from: Address, req: { address: Address; abi: Abi; functionName: string; args: readonly unknown[] }) {
  const { request } = await pub.simulateContract({ ...req, account: from } as never)
  const hash = await wallet(from).writeContract(request as never)
  const receipt = await pub.waitForTransactionReceipt({ hash })
  if (receipt.status !== 'success') throw new Error(`${req.functionName} reverted`)
  return receipt
}

export async function increaseTime(seconds: number) {
  await pub.request({ method: 'evm_increaseTime' as never, params: [seconds] as never })
  await pub.request({ method: 'evm_mine' as never, params: [] as never })
}

export async function chainNow() {
  return Number((await pub.getBlock()).timestamp)
}
