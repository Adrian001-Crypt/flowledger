import type { DeliveryMetadata, MemoMetadata, ProjectMetadata } from './hash'

/**
 * Runtime validation for content-addressed metadata. A matching hash only proves the bytes are the
 * ones referenced on-chain; anyone can store any JSON and reference it from a permissionless
 * createProject. Every reader therefore validates structure before use and falls back to on-chain
 * data (ids, amounts, addresses) when validation fails. The server applies the same rules on write.
 */

export interface RejectionMetadata {
  kind: 'flowledger.rejection/v1'
  reason: string
  nonce: string
}

export const METADATA_LIMITS = {
  name: 120,
  title: 120,
  description: 2_000,
  note: 4_000,
  reason: 2_000,
  milestones: 20,
  links: 10,
  link: 500,
  short: 80,
} as const

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)
const text = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max
const optText = (v: unknown, max: number) => v === undefined || text(v, max)
const onlyKeys = (o: Obj, keys: string[]) => Object.keys(o).every((k) => keys.includes(k))
const decimalId = (v: unknown): v is string => typeof v === 'string' && /^[1-9]\d{0,29}$/.test(v)
const httpLink = (v: unknown) => {
  if (!text(v, METADATA_LIMITS.link)) return false
  try {
    const u = new URL(v)
    return u.protocol === 'https:' || u.protocol === 'http:'
  } catch {
    return false
  }
}

export function parseProjectMetadata(v: unknown): ProjectMetadata | null {
  if (!isObj(v) || v.kind !== 'flowledger.project/v1' || !onlyKeys(v, ['kind', 'name', 'description', 'milestones', 'workspaceId'])) return null
  if (!text(v.name, METADATA_LIMITS.name) || !text(v.description, METADATA_LIMITS.description) || !optText(v.workspaceId, METADATA_LIMITS.short)) return null
  if (!Array.isArray(v.milestones) || v.milestones.length > METADATA_LIMITS.milestones) return null
  for (const m of v.milestones) {
    if (!isObj(m) || !onlyKeys(m, ['title', 'description']) || !text(m.title, METADATA_LIMITS.title) || !optText(m.description, METADATA_LIMITS.description)) return null
  }
  return v as unknown as ProjectMetadata
}

export function parseMemoMetadata(v: unknown): MemoMetadata | null {
  if (!isObj(v) || v.kind !== 'flowledger.memo/v1' || !onlyKeys(v, ['kind', 'title', 'note', 'projectId', 'category'])) return null
  if (!text(v.title, METADATA_LIMITS.title) || !optText(v.note, METADATA_LIMITS.note) || !optText(v.category, METADATA_LIMITS.short)) return null
  if (v.projectId !== undefined && !decimalId(v.projectId)) return null
  return v as unknown as MemoMetadata
}

export function parseDeliveryMetadata(v: unknown): DeliveryMetadata | null {
  if (!isObj(v) || v.kind !== 'flowledger.delivery/v1' || !onlyKeys(v, ['kind', 'projectId', 'milestoneIndex', 'note', 'links', 'submittedBy', 'nonce'])) return null
  if (!decimalId(v.projectId) || !Number.isInteger(v.milestoneIndex) || (v.milestoneIndex as number) < 0 || (v.milestoneIndex as number) >= METADATA_LIMITS.milestones) return null
  if (!text(v.note, METADATA_LIMITS.note) || !text(v.nonce, METADATA_LIMITS.short)) return null
  if (typeof v.submittedBy !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(v.submittedBy)) return null
  if (!Array.isArray(v.links) || v.links.length > METADATA_LIMITS.links || !v.links.every(httpLink)) return null
  return v as unknown as DeliveryMetadata
}

export function parseRejectionMetadata(v: unknown): RejectionMetadata | null {
  if (!isObj(v) || v.kind !== 'flowledger.rejection/v1' || !onlyKeys(v, ['kind', 'reason', 'nonce'])) return null
  if (!text(v.reason, METADATA_LIMITS.reason) || !text(v.nonce, METADATA_LIMITS.short)) return null
  return v as unknown as RejectionMetadata
}

/** Validates any supported kind; returns an error message for the API, or null when valid. */
export function metadataError(v: unknown): string | null {
  if (!isObj(v)) return 'content must be a JSON object'
  const parsers: Record<string, (x: unknown) => unknown> = {
    'flowledger.project/v1': parseProjectMetadata,
    'flowledger.memo/v1': parseMemoMetadata,
    'flowledger.delivery/v1': parseDeliveryMetadata,
    'flowledger.rejection/v1': parseRejectionMetadata,
  }
  // Own properties only: "toString" or "__proto__" must not resolve to something on Object.prototype.
  const parse = typeof v.kind === 'string' && Object.hasOwn(parsers, v.kind) ? parsers[v.kind] : undefined
  if (!parse) return 'unsupported metadata kind'
  return parse(v) ? null : `invalid ${v.kind} metadata`
}

/**
 * A delivery is only shown as content when it is the right shape AND it describes this very
 * milestone and was written by the payee. Anything else is treated as unavailable.
 */
export function deliveryFor(v: unknown, ctx: { projectId: bigint; milestoneIndex: number; payee: string }): DeliveryMetadata | null {
  const d = parseDeliveryMetadata(v)
  if (!d) return null
  if (d.projectId !== ctx.projectId.toString() || d.milestoneIndex !== ctx.milestoneIndex || d.submittedBy.toLowerCase() !== ctx.payee.toLowerCase()) return null
  return d
}
