import { isReady, type Deployment, type ReadyDeployment } from '../shared/deployments'

const files = import.meta.glob('../../deployments/*.json', { eager: true, import: 'default' }) as Record<string, Deployment>

export const deployments: Record<string, Deployment> = Object.fromEntries(
  Object.entries(files).map(([path, d]) => [path.split('/').pop()!.replace('.json', ''), d]),
)

export type AppMode = 'demo' | 'local' | 'live'

export const LIVE_NETWORK = (import.meta.env.VITE_LIVE_NETWORK as 'arc-mainnet' | 'arc-testnet' | undefined) ?? 'arc-mainnet'

export function deploymentFor(mode: AppMode): ReadyDeployment | null {
  if (mode === 'demo') return null
  const d = deployments[mode === 'local' ? 'local' : LIVE_NETWORK]
  return isReady(d) ? d : null
}

export function rawDeploymentFor(mode: AppMode): Deployment | null {
  if (mode === 'demo') return null
  return deployments[mode === 'local' ? 'local' : LIVE_NETWORK] ?? null
}
