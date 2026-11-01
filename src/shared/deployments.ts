import type { Address, Hex } from 'viem'

export type DeploymentStatus = 'deployed' | 'pending'

/** Shape of deployments/<network>.json. Only `deployed` records are used by the app. */
export interface Deployment {
  network: 'local' | 'arc-mainnet' | 'arc-testnet'
  status: DeploymentStatus
  chainId: number
  rpcUrl?: string
  usdc: Address | null
  contracts: { FlowEscrow: Address | null; FlowSplitter: Address | null; FlowSchedule: Address | null }
  deployBlock: number | null
  deployTxs?: Partial<Record<'FlowEscrow' | 'FlowSplitter' | 'FlowSchedule' | 'MockUSDC', Hex>>
  deployedAt?: string
  deployer?: Address
  gitCommit?: string | null
  contractVersion: string
  notes?: string
}

export interface ReadyDeployment extends Deployment {
  status: 'deployed'
  usdc: Address
  contracts: { FlowEscrow: Address; FlowSplitter: Address; FlowSchedule: Address }
  deployBlock: number
}

export function isReady(d: Deployment | null | undefined): d is ReadyDeployment {
  return !!d && d.status === 'deployed' && !!d.usdc && !!d.contracts.FlowEscrow &&
    !!d.contracts.FlowSplitter && !!d.contracts.FlowSchedule && d.deployBlock !== null
}

export const CONTRACT_VERSION = '0.1.0'
