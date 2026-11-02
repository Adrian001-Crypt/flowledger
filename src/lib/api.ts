import type { Address, Hex } from 'viem'
import type { ChainEvent } from '../shared/domain'
import type { AppActivity, Workspace } from '../shared/workspace'

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message)
  }
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await fetch(`/api${path}`, { credentials: 'same-origin', headers: { 'content-type': 'application/json' }, ...init })
  } catch {
    throw new ApiError(0, 'Workspace service is unreachable')
  }
  const text = await res.text()
  const body = text ? JSON.parse(text) : null
  if (!res.ok) throw new ApiError(res.status, body?.error ?? res.statusText)
  return body as T
}

export interface IndexerStatus {
  chainId: number
  network: string
  deployBlock: number
  cursor: number // last fully indexed block
  head: number | null
  lagBlocks: number | null
  lastSyncAt: string | null
  lastError: string | null
  trackedAddresses: Address[]
  contracts: Address[]
  syncing: boolean
}

export interface Health {
  ok: boolean
  version: string
  indexers: IndexerStatus[]
}

/** Must not exceed the server's per-request limit (server/app.ts). 100 hashes keep the URL under ~7 KB. */
export const BLOB_BATCH = 100

export const api = {
  health: () => req<Health>('/health'),
  indexerStatus: (chainId: number) => req<IndexerStatus>(`/indexer/status?chainId=${chainId}`),
  resync: (chainId: number) => req<{ ok: true }>(`/indexer/resync`, { method: 'POST', body: JSON.stringify({ chainId }) }),
  events: (chainId: number) => req<{ events: ChainEvent[]; status: IndexerStatus }>(`/events?chainId=${chainId}`),
  putBlob: (content: unknown) => req<{ hash: Hex }>('/blobs', { method: 'POST', body: JSON.stringify({ content }) }),
  getBlobs: (hashes: string[]) =>
    hashes.length ? req<{ blobs: Record<string, unknown>; truncated?: boolean }>(`/blobs?hashes=${hashes.join(',')}`) : Promise.resolve({ blobs: {}, truncated: false }),
  /**
   * Fetches any number of blobs in batches (the service answers at most BLOB_BATCH per request).
   * A failed or truncated batch does not discard the others; `incomplete` reports it.
   */
  getBlobsAll: async (hashes: string[]) => {
    const blobs: Record<string, unknown> = {}
    let incomplete = false
    for (let i = 0; i < hashes.length; i += BLOB_BATCH) {
      try {
        const r = await api.getBlobs(hashes.slice(i, i + BLOB_BATCH))
        Object.assign(blobs, r.blobs)
        if (r.truncated) incomplete = true
      } catch {
        incomplete = true
      }
    }
    return { blobs, incomplete }
  },
  nonce: () => req<{ nonce: string }>('/auth/nonce'),
  verify: (message: string, signature: Hex) => req<{ address: Address; expiresAt: string }>('/auth/verify', { method: 'POST', body: JSON.stringify({ message, signature }) }),
  me: () => req<{ address: Address; chainId: number; expiresAt: string }>('/auth/me'),
  logout: () => req<{ ok: true }>('/auth/logout', { method: 'POST' }),
  workspaces: () => req<{ workspaces: Workspace[] }>('/workspaces'),
  createWorkspace: (body: { name: string; description: string; contactEmail?: string; memberName: string }) =>
    req<{ workspace: Workspace }>('/workspaces', { method: 'POST', body: JSON.stringify(body) }),
  updateWorkspace: (id: string, body: Partial<Pick<Workspace, 'name' | 'description' | 'contactEmail'>>) =>
    req<{ workspace: Workspace }>(`/workspaces/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  upsertMember: (id: string, body: { address: string; name: string; role: string; title?: string; email?: string }) =>
    req<{ workspace: Workspace }>(`/workspaces/${id}/members`, { method: 'PUT', body: JSON.stringify(body) }),
  removeMember: (id: string, address: string) => req<{ workspace: Workspace }>(`/workspaces/${id}/members/${address}`, { method: 'DELETE' }),
  upsertLabel: (id: string, body: { address: string; label: string; kind: string; note?: string }) =>
    req<{ workspace: Workspace }>(`/workspaces/${id}/address-book`, { method: 'PUT', body: JSON.stringify(body) }),
  removeLabel: (id: string, address: string) => req<{ workspace: Workspace }>(`/workspaces/${id}/address-book/${address}`, { method: 'DELETE' }),
  upsertBudget: (id: string, body: Record<string, unknown>) => req<{ workspace: Workspace }>(`/workspaces/${id}/budgets`, { method: 'PUT', body: JSON.stringify(body) }),
  removeBudget: (id: string, budgetId: string) => req<{ workspace: Workspace }>(`/workspaces/${id}/budgets/${budgetId}`, { method: 'DELETE' }),
  upsertTemplate: (id: string, body: Record<string, unknown>) => req<{ workspace: Workspace }>(`/workspaces/${id}/templates`, { method: 'PUT', body: JSON.stringify(body) }),
  removeTemplate: (id: string, tid: string) => req<{ workspace: Workspace }>(`/workspaces/${id}/templates/${tid}`, { method: 'DELETE' }),
  activity: (id: string) => req<{ activity: AppActivity[] }>(`/workspaces/${id}/activity`),
}
