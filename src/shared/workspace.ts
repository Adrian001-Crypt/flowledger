import type { Address } from 'viem'

/**
 * Application-layer workspace model. Roles here gate ONLY off-chain metadata edits (members,
 * labels, budgets, templates). They never grant or revoke control over on-chain funds: contract
 * permissions are fixed per project/payment (payer / payee) and enforced by the contracts.
 */
export type Role = 'owner' | 'manager' | 'viewer'

export interface Member {
  address: Address
  name: string
  role: Role
  title?: string
  email?: string
  addedAt: string
}

export interface AddressLabel {
  address: Address
  label: string
  kind: 'member' | 'client' | 'contractor' | 'treasury' | 'other'
  note?: string
}

export interface Budget {
  id: string
  /** On-chain project id this budget tracks, or a free-form category. */
  projectId: string | null
  category: string
  /** USDC 6-decimal units as a decimal string. */
  amount: string
  alertPercent: number
  note?: string
}

export interface SplitTemplate {
  id: string
  name: string
  recipients: { address: Address; label: string; bps: number }[]
  updatedAt: string
}

export interface Workspace {
  id: string
  name: string
  description: string
  contactEmail?: string
  createdAt: string
  members: Member[]
  addressBook: AddressLabel[]
  budgets: Budget[]
  splitTemplates: SplitTemplate[]
}

export interface AppActivity {
  id: string
  workspaceId: string
  actor: Address
  action: string
  detail: string
  at: string
}

export type Permission = 'workspace.edit' | 'members.manage' | 'addressBook.edit' | 'budgets.edit' | 'templates.edit' | 'indexer.resync'

const matrix: Record<Role, Permission[]> = {
  owner: ['workspace.edit', 'members.manage', 'addressBook.edit', 'budgets.edit', 'templates.edit', 'indexer.resync'],
  manager: ['addressBook.edit', 'budgets.edit', 'templates.edit'],
  viewer: [],
}

export function can(role: Role | null | undefined, p: Permission): boolean {
  return !!role && matrix[role].includes(p)
}

export function roleOf(ws: Workspace | null | undefined, address: string | null | undefined): Role | null {
  if (!ws || !address) return null
  return ws.members.find((m) => m.address.toLowerCase() === address.toLowerCase())?.role ?? null
}

export function workspaceAddresses(ws: Workspace | null | undefined): Address[] {
  if (!ws) return []
  const set = new Map<string, Address>()
  for (const m of ws.members) set.set(m.address.toLowerCase(), m.address)
  for (const a of ws.addressBook) if (a.kind === 'member' || a.kind === 'treasury') set.set(a.address.toLowerCase(), a.address)
  return [...set.values()]
}
