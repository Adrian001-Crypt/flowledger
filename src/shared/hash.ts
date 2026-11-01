import { keccak256, toBytes, type Hex } from 'viem'

/** Deterministic JSON: sorted keys, no whitespace. Used for content-addressed metadata. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(value))
}

function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys)
  if (v && typeof v === 'object') {
    return Object.fromEntries(
      Object.keys(v as Record<string, unknown>)
        .sort()
        .map((k) => [k, sortKeys((v as Record<string, unknown>)[k])]),
    )
  }
  return v
}

export function hashJson(value: unknown): Hex {
  return keccak256(toBytes(canonicalJson(value)))
}

/** Off-chain project metadata; only its hash is stored on-chain. */
export interface ProjectMetadata {
  kind: 'flowledger.project/v1'
  name: string
  description: string
  milestones: { title: string; description?: string }[]
  workspaceId?: string
}

/** Off-chain delivery note; only its hash is stored on-chain. Put sensitive files behind your own access control. */
export interface DeliveryMetadata {
  kind: 'flowledger.delivery/v1'
  projectId: string
  milestoneIndex: number
  note: string
  links: string[]
  submittedBy: string
  nonce: string
}

export interface MemoMetadata {
  kind: 'flowledger.memo/v1'
  title: string
  note?: string
  projectId?: string
  category?: string
}
