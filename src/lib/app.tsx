import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useConnection, useDisconnect, usePublicClient } from 'wagmi'
import type { Address, Chain, PublicClient } from 'viem'
import { arcMainnet, arcTestnet, localAnvil } from '../shared/chains'
import type { ReadyDeployment } from '../shared/deployments'
import type { Dataset } from '../shared/domain'
import { workspaceAddresses, type Workspace } from '../shared/workspace'
import { api, ApiError, type Health, type IndexerStatus } from './api'
import { loadChainDataset } from './chainData'
import { buildDemoDataset, DEMO, demoWorkspace } from './demo'
import { deploymentFor, LIVE_NETWORK, MODE_KEY, rawDeploymentFor, storedMode, type AppMode } from './deployments'
import { isLocalConnector } from './wagmi'

const WS_KEY = 'flowledger.workspace'
const INDEXER_MAX_LAG = 20

interface Session {
  address: Address
  expiresAt: string
}

interface AppState {
  mode: AppMode
  setMode: (m: AppMode) => void
  deployment: ReadyDeployment | null
  /** Deployment file exists but is not usable (e.g. pending). */
  deploymentPending: boolean
  expectedChain: Chain | null
  health: Health | null
  apiOnline: boolean
  // data
  dataset: Dataset | null
  datasetLoading: boolean
  datasetError: string | null
  indexer: IndexerStatus | null
  historySource: 'demo' | 'indexer' | 'direct-rpc' | null
  refresh: () => Promise<void>
  // session & workspace (Local/Live use the service; Demo uses the fixture)
  session: Session | null
  setSession: (s: Session | null) => void
  workspaces: Workspace[]
  workspace: Workspace | null
  selectWorkspace: (id: string) => void
  setWorkspaceData: (ws: Workspace) => void
  workspaceError: string | null
  /** Addresses whose activity the dashboards summarize. */
  scopeAddresses: Address[]
  publicClient: PublicClient | null
}

const Ctx = createContext<AppState | null>(null)

export function AppProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<AppMode>(storedMode)
  const qc = useQueryClient()
  const { address, connector } = useConnection()
  const disconnect = useDisconnect()
  const deployment = deploymentFor(mode)
  const raw = rawDeploymentFor(mode)
  const expectedChain = mode === 'local' ? localAnvil : mode === 'live' ? (LIVE_NETWORK === 'arc-testnet' ? arcTestnet : arcMainnet) : null
  const publicClient = (usePublicClient({ chainId: expectedChain?.id ?? localAnvil.id }) ?? null) as PublicClient | null

  const setMode = useCallback((m: AppMode) => {
    try {
      localStorage.setItem(MODE_KEY, m)
    } catch {
      /* ignore */
    }
    // Local test signers belong to the local chain only; never carry one into Demo or Live.
    if (m !== 'local' && isLocalConnector(connector)) disconnect.mutate({ connector })
    setModeState(m)
  }, [connector, disconnect])

  const healthQ = useQuery({
    queryKey: ['health'],
    queryFn: api.health,
    enabled: mode !== 'demo',
    retry: false,
    refetchInterval: 10_000,
  })
  const health = healthQ.data ?? null
  const apiOnline = !!health?.ok
  // Only use the indexer while it is healthy and caught up; otherwise read history directly from RPC
  // rather than show an incomplete ledger as if it were complete.
  const indexerReady = !!deployment && !!health?.indexers.some((i) => i.chainId === deployment.chainId && !i.lastError && i.lagBlocks !== null && i.lagBlocks <= INDEXER_MAX_LAG)

  // ---- session
  const [sessionOverride, setSessionOverride] = useState<Session | null | undefined>(undefined)
  const meQ = useQuery({
    queryKey: ['me', mode],
    queryFn: async () => {
      try {
        return await api.me()
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) return null
        throw e
      }
    },
    enabled: mode !== 'demo' && apiOnline,
    retry: false,
  })
  const sessionCandidate = sessionOverride !== undefined ? sessionOverride : (meQ.data ?? null)
  // A session is only valid for the currently connected wallet.
  const session = sessionCandidate && address && sessionCandidate.address.toLowerCase() === address.toLowerCase() ? sessionCandidate : null
  const setSession = useCallback(
    (s: Session | null) => {
      setSessionOverride(s)
      qc.invalidateQueries({ queryKey: ['workspaces'] })
    },
    [qc],
  )

  // ---- workspaces
  const wsQ = useQuery({
    queryKey: ['workspaces', session?.address],
    queryFn: async () => (await api.workspaces()).workspaces,
    enabled: mode !== 'demo' && !!session,
    retry: false,
  })
  const [selectedWs, setSelectedWs] = useState<string | null>(() => {
    try {
      return localStorage.getItem(WS_KEY)
    } catch {
      return null
    }
  })
  const workspaces = useMemo(() => (mode === 'demo' ? [demoWorkspace] : (wsQ.data ?? [])), [mode, wsQ.data])
  const workspace = workspaces.find((w) => w.id === selectedWs) ?? workspaces[0] ?? null
  const selectWorkspace = useCallback((id: string) => {
    setSelectedWs(id)
    try {
      localStorage.setItem(WS_KEY, id)
    } catch {
      /* ignore */
    }
  }, [])
  const setWorkspaceData = useCallback(
    (ws: Workspace) => {
      qc.setQueryData<Workspace[]>(['workspaces', session?.address], (old) => {
        const list = old ?? []
        return list.some((w) => w.id === ws.id) ? list.map((w) => (w.id === ws.id ? ws : w)) : [...list, ws]
      })
    },
    [qc, session?.address],
  )

  const wsAddrs = useMemo(() => workspaceAddresses(workspace), [workspace])
  const scopeAddresses = useMemo<Address[]>(() => {
    if (mode === 'demo') return wsAddrs
    const set = new Map<string, Address>()
    if (address) set.set(address.toLowerCase(), address)
    for (const a of wsAddrs) set.set(a.toLowerCase(), a)
    return [...set.values()]
  }, [mode, wsAddrs, address])

  // ---- dataset
  const demoData = useMemo(() => (mode === 'demo' ? buildDemoDataset() : null), [mode])
  const chainQ = useQuery({
    queryKey: ['dataset', mode, deployment?.chainId, deployment?.contracts.FlowEscrow, indexerReady, scopeAddresses.join(',')],
    queryFn: () => loadChainDataset(publicClient!, deployment!, { useIndexer: indexerReady, tracked: scopeAddresses }),
    enabled: mode !== 'demo' && !!deployment && !!publicClient && !healthQ.isLoading,
    refetchInterval: mode === 'local' ? 4_000 : 12_000,
    retry: 1,
  })

  const refresh = useCallback(async () => {
    await qc.invalidateQueries({ queryKey: ['dataset'] })
    await qc.invalidateQueries({ queryKey: ['balances'] })
  }, [qc])

  const value: AppState = {
    mode,
    setMode,
    deployment,
    deploymentPending: mode !== 'demo' && !deployment && !!raw,
    expectedChain,
    health,
    apiOnline,
    dataset: mode === 'demo' ? demoData : (chainQ.data?.dataset ?? null),
    datasetLoading: mode !== 'demo' && chainQ.isLoading,
    datasetError: chainQ.error ? (chainQ.error as Error).message : null,
    indexer: chainQ.data?.indexer ?? null,
    historySource: mode === 'demo' ? 'demo' : (chainQ.data?.historySource ?? null),
    refresh,
    session: mode === 'demo' ? null : session,
    setSession,
    workspaces,
    workspace,
    selectWorkspace,
    setWorkspaceData,
    workspaceError: wsQ.error ? (wsQ.error as Error).message : null,
    scopeAddresses,
    publicClient,
  }
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useApp() {
  const v = useContext(Ctx)
  if (!v) throw new Error('useApp outside AppProvider')
  return v
}

/** Resolve an address to a workspace label, if any. */
export function useLabeler() {
  const { workspace, deployment, mode } = useApp()
  return useMemo(() => {
    const map = new Map<string, string>()
    for (const a of workspace?.addressBook ?? []) map.set(a.address.toLowerCase(), a.label)
    for (const m of workspace?.members ?? []) if (!map.has(m.address.toLowerCase())) map.set(m.address.toLowerCase(), m.name)
    if (deployment) {
      map.set(deployment.contracts.FlowEscrow.toLowerCase(), 'FlowEscrow contract')
      map.set(deployment.contracts.FlowSplitter.toLowerCase(), 'FlowSplitter contract')
      map.set(deployment.contracts.FlowSchedule.toLowerCase(), 'FlowSchedule contract')
    }
    if (mode === 'demo') {
      map.set(DEMO.escrow.toLowerCase(), 'FlowEscrow (demo)')
      map.set(DEMO.schedule.toLowerCase(), 'FlowSchedule (demo)')
      map.set(DEMO.tools.toLowerCase(), 'Design tools vendor (demo)')
    }
    return (a: string | null | undefined) => (a ? (map.get(a.toLowerCase()) ?? null) : null)
  }, [workspace, deployment, mode])
}
