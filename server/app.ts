import { randomUUID } from 'node:crypto'
import { Hono, type Context } from 'hono'
import { getAddress, isAddress, type Address, type Hex, type PublicClient } from 'viem'
import { canonicalJson, hashJson } from '../src/shared/hash'
import { can, roleOf, workspaceAddresses, type AppActivity, type Permission, type Role, type Workspace } from '../src/shared/workspace'
import { createSession, destroySession, getSession, issueNonce, verifySiwe } from './auth'
import type { DB } from './db'
import type { Indexer } from './indexer'

export interface AppDeps {
  db: DB
  indexers: Indexer[]
  clients: Record<number, PublicClient>
  allowedDomains: string[]
  version: string
}

class HttpError extends Error {
  constructor(public status: 400 | 401 | 403 | 404 | 413 | 429, message: string) {
    super(message)
  }
}

const str = (v: unknown, max: number, field: string, required = true): string => {
  if (v === undefined || v === null || v === '') {
    if (required) throw new HttpError(400, `${field} is required`)
    return ''
  }
  if (typeof v !== 'string') throw new HttpError(400, `${field} must be a string`)
  const s = v.trim()
  if (s.length > max) throw new HttpError(400, `${field} is too long (max ${max})`)
  return s
}
const addr = (v: unknown, field = 'address'): Address => {
  if (typeof v !== 'string' || !isAddress(v, { strict: false }) || /^0x0{40}$/i.test(v)) throw new HttpError(400, `${field} is not a valid address`)
  return getAddress(v)
}

export function allWorkspaces(db: DB): Workspace[] {
  return (db.prepare('SELECT data FROM workspaces ORDER BY created_at').all() as { data: string }[]).map((r) => JSON.parse(r.data))
}

export function trackedAddresses(db: DB, extra: string[] = []): Address[] {
  const set = new Map<string, Address>()
  for (const ws of allWorkspaces(db)) for (const a of workspaceAddresses(ws)) set.set(a.toLowerCase(), a)
  for (const a of extra) if (isAddress(a, { strict: false })) set.set(a.toLowerCase(), getAddress(a))
  return [...set.values()]
}

export function createApp(deps: AppDeps) {
  const { db } = deps
  const app = new Hono().basePath('/api')
  const hits = new Map<string, { n: number; t: number }>()

  app.onError((err, c) => {
    if (err instanceof HttpError) return c.json({ error: err.message }, err.status)
    if (err instanceof SyntaxError) return c.json({ error: 'Malformed JSON body' }, 400)
    console.error(err)
    return c.json({ error: 'Internal error' }, 500)
  })

  // Mutations must be JSON: blocks cross-site form posts (no CORS is enabled on this API).
  app.use('*', async (c, next) => {
    if (c.req.method !== 'GET' && c.req.method !== 'HEAD' && !(c.req.header('content-type') ?? '').includes('application/json')) {
      throw new HttpError(400, 'Content-Type must be application/json')
    }
    await next()
  })

  const rateLimit = (c: Context, bucket: string, perMinute: number) => {
    const key = `${bucket}:${c.req.header('x-forwarded-for') ?? 'local'}`
    const now = Date.now()
    const h = hits.get(key)
    if (!h || now - h.t > 60_000) hits.set(key, { n: 1, t: now })
    else if (++h.n > perMinute) throw new HttpError(429, 'Too many requests')
  }

  const requireSession = (c: Context) => {
    const s = getSession(c, db)
    if (!s) throw new HttpError(401, 'Sign in required')
    return s
  }
  const loadWs = (id: string): Workspace => {
    const row = db.prepare('SELECT data FROM workspaces WHERE id = ?').get(id) as { data: string } | undefined
    if (!row) throw new HttpError(404, 'Workspace not found')
    return JSON.parse(row.data)
  }
  const saveWs = (ws: Workspace) => {
    db.prepare('UPDATE workspaces SET data = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(ws), new Date().toISOString(), ws.id)
  }
  const log = (ws: Workspace, actor: Address, action: string, detail: string) => {
    const a: AppActivity = { id: randomUUID(), workspaceId: ws.id, actor, action, detail, at: new Date().toISOString() }
    db.prepare('INSERT INTO activity (id, workspace_id, actor, action, detail, at) VALUES (?, ?, ?, ?, ?, ?)').run(a.id, a.workspaceId, a.actor, a.action, a.detail, a.at)
  }
  const authorize = (c: Context, id: string, perm: Permission | 'read') => {
    const s = requireSession(c)
    const ws = loadWs(id)
    const role = roleOf(ws, s.address)
    if (!role) throw new HttpError(403, 'Not a member of this workspace')
    if (perm !== 'read' && !can(role, perm)) throw new HttpError(403, `Your role (${role}) cannot do this`)
    return { s, ws, role }
  }

  // ---------------------------------------------------------------- health & indexer
  app.get('/health', (c) => c.json({ ok: true, version: deps.version, indexers: deps.indexers.map((i) => i.status()) }))

  const indexerFor = (chainId: number) => {
    const ix = deps.indexers.find((i) => i.chainId === chainId)
    if (!ix) throw new HttpError(404, `No indexer for chain ${chainId}`)
    return ix
  }
  app.get('/indexer/status', (c) => c.json(indexerFor(Number(c.req.query('chainId'))).status()))
  app.get('/events', (c) => {
    const ix = indexerFor(Number(c.req.query('chainId')))
    return c.json({ events: ix.events(), status: ix.status() })
  })
  app.post('/indexer/resync', async (c) => {
    const s = requireSession(c)
    const { chainId } = await c.req.json()
    const ix = indexerFor(Number(chainId))
    if (ix.cfg.key !== 'local' && !allWorkspaces(db).some((w) => roleOf(w, s.address) === 'owner')) throw new HttpError(403, 'Only workspace owners can resync a live indexer')
    ix.reset(`manual resync by ${s.address}`)
    return c.json({ ok: true })
  })

  // ---------------------------------------------------------------- content-addressed metadata
  app.post('/blobs', async (c) => {
    rateLimit(c, 'blobs', 120)
    const body = await c.req.json()
    if (body?.content === undefined || typeof body.content !== 'object' || body.content === null) throw new HttpError(400, 'content must be a JSON object')
    const text = canonicalJson(body.content)
    if (text.length > 16_384) throw new HttpError(413, 'Metadata too large (16 KB max)')
    const hash = hashJson(body.content).toLowerCase()
    db.prepare('INSERT OR IGNORE INTO blobs (hash, content, created_at) VALUES (?, ?, ?)').run(hash, text, new Date().toISOString())
    return c.json({ hash })
  })
  app.get('/blobs', (c) => {
    const hashes = (c.req.query('hashes') ?? '').split(',').map((h) => h.toLowerCase()).filter((h) => /^0x[0-9a-f]{64}$/.test(h)).slice(0, 200)
    const blobs: Record<string, unknown> = {}
    const q = db.prepare('SELECT content FROM blobs WHERE hash = ?')
    for (const h of hashes) {
      const row = q.get(h) as { content: string } | undefined
      if (row) blobs[h] = JSON.parse(row.content)
    }
    return c.json({ blobs })
  })

  // ---------------------------------------------------------------- SIWE auth
  app.get('/auth/nonce', (c) => {
    rateLimit(c, 'nonce', 60)
    return c.json({ nonce: issueNonce(db) })
  })
  app.post('/auth/verify', async (c) => {
    rateLimit(c, 'verify', 30)
    const { message, signature } = await c.req.json()
    if (typeof message !== 'string' || typeof signature !== 'string') throw new HttpError(400, 'message and signature required')
    try {
      const s = await verifySiwe(db, message, signature as Hex, { allowedDomains: deps.allowedDomains, host: c.req.header('host'), clients: deps.clients })
      createSession(c, db, s)
      return c.json({ address: s.address, expiresAt: new Date(s.expiresAt * 1000).toISOString() })
    } catch (e) {
      throw new HttpError(401, (e as Error).message)
    }
  })
  app.get('/auth/me', (c) => {
    const s = requireSession(c)
    return c.json({ address: s.address, chainId: s.chainId, expiresAt: new Date(s.expiresAt * 1000).toISOString() })
  })
  app.post('/auth/logout', (c) => {
    destroySession(c, db)
    return c.json({ ok: true })
  })

  // ---------------------------------------------------------------- workspaces
  app.get('/workspaces', (c) => {
    const s = requireSession(c)
    return c.json({ workspaces: allWorkspaces(db).filter((w) => roleOf(w, s.address)) })
  })
  app.post('/workspaces', async (c) => {
    const s = requireSession(c)
    const b = await c.req.json()
    const now = new Date().toISOString()
    const ws: Workspace = {
      id: randomUUID(),
      name: str(b.name, 80, 'name'),
      description: str(b.description, 500, 'description', false),
      contactEmail: str(b.contactEmail, 120, 'contactEmail', false) || undefined,
      createdAt: now,
      members: [{ address: s.address, name: str(b.memberName, 80, 'memberName'), role: 'owner', addedAt: now }],
      addressBook: [{ address: s.address, label: str(b.memberName, 80, 'memberName'), kind: 'member' }],
      budgets: [],
      splitTemplates: [],
    }
    db.prepare('INSERT INTO workspaces (id, data, created_at, updated_at) VALUES (?, ?, ?, ?)').run(ws.id, JSON.stringify(ws), now, now)
    log(ws, s.address, 'workspace.create', `created workspace “${ws.name}”`)
    return c.json({ workspace: ws })
  })
  app.get('/workspaces/:id', (c) => c.json({ workspace: authorize(c, c.req.param('id'), 'read').ws }))
  app.patch('/workspaces/:id', async (c) => {
    const { s, ws } = authorize(c, c.req.param('id'), 'workspace.edit')
    const b = await c.req.json()
    if (b.name !== undefined) ws.name = str(b.name, 80, 'name')
    if (b.description !== undefined) ws.description = str(b.description, 500, 'description', false)
    if (b.contactEmail !== undefined) ws.contactEmail = str(b.contactEmail, 120, 'contactEmail', false) || undefined
    saveWs(ws)
    log(ws, s.address, 'workspace.update', 'updated the workspace profile')
    return c.json({ workspace: ws })
  })
  app.put('/workspaces/:id/members', async (c) => {
    const { s, ws } = authorize(c, c.req.param('id'), 'members.manage')
    const b = await c.req.json()
    const address = addr(b.address)
    const role = b.role as Role
    if (!['owner', 'manager', 'viewer'].includes(role)) throw new HttpError(400, 'Invalid role')
    const existing = ws.members.find((m) => m.address.toLowerCase() === address.toLowerCase())
    if (existing && existing.role === 'owner' && role !== 'owner' && ws.members.filter((m) => m.role === 'owner').length === 1) throw new HttpError(400, 'A workspace needs at least one owner')
    const member = { address, name: str(b.name, 80, 'name'), role, title: str(b.title, 80, 'title', false) || undefined, email: str(b.email, 120, 'email', false) || undefined, addedAt: existing?.addedAt ?? new Date().toISOString() }
    ws.members = existing ? ws.members.map((m) => (m === existing ? member : m)) : [...ws.members, member]
    if (!ws.addressBook.some((a) => a.address.toLowerCase() === address.toLowerCase())) ws.addressBook.push({ address, label: member.name, kind: 'member' })
    saveWs(ws)
    log(ws, s.address, existing ? 'member.update' : 'member.add', `${existing ? 'set' : 'added'} ${member.name} as ${role}`)
    return c.json({ workspace: ws })
  })
  app.delete('/workspaces/:id/members/:address', (c) => {
    const { s, ws } = authorize(c, c.req.param('id'), 'members.manage')
    const address = addr(c.req.param('address'))
    const target = ws.members.find((m) => m.address.toLowerCase() === address.toLowerCase())
    if (!target) throw new HttpError(404, 'Member not found')
    if (target.role === 'owner' && ws.members.filter((m) => m.role === 'owner').length === 1) throw new HttpError(400, 'Cannot remove the last owner')
    ws.members = ws.members.filter((m) => m !== target)
    saveWs(ws)
    log(ws, s.address, 'member.remove', `removed ${target.name}`)
    return c.json({ workspace: ws })
  })
  app.put('/workspaces/:id/address-book', async (c) => {
    const { s, ws } = authorize(c, c.req.param('id'), 'addressBook.edit')
    const b = await c.req.json()
    const address = addr(b.address)
    const kind = ['member', 'client', 'contractor', 'treasury', 'other'].includes(b.kind) ? b.kind : 'other'
    const entry = { address, label: str(b.label, 80, 'label'), kind, note: str(b.note, 200, 'note', false) || undefined }
    ws.addressBook = [...ws.addressBook.filter((a) => a.address.toLowerCase() !== address.toLowerCase()), entry]
    saveWs(ws)
    log(ws, s.address, 'label.upsert', `labelled ${address.slice(0, 8)}… as “${entry.label}”`)
    return c.json({ workspace: ws })
  })
  app.delete('/workspaces/:id/address-book/:address', (c) => {
    const { s, ws } = authorize(c, c.req.param('id'), 'addressBook.edit')
    const address = addr(c.req.param('address'))
    ws.addressBook = ws.addressBook.filter((a) => a.address.toLowerCase() !== address.toLowerCase())
    saveWs(ws)
    log(ws, s.address, 'label.remove', `removed label for ${address.slice(0, 8)}…`)
    return c.json({ workspace: ws })
  })
  app.put('/workspaces/:id/budgets', async (c) => {
    const { s, ws } = authorize(c, c.req.param('id'), 'budgets.edit')
    const b = await c.req.json()
    if (typeof b.amount !== 'string' || !/^\d{1,21}$/.test(b.amount) || BigInt(b.amount) === 0n) throw new HttpError(400, 'amount must be a positive integer string (USDC 6-decimal units)')
    const id = typeof b.id === 'string' && b.id ? b.id : randomUUID()
    const budget = { id, category: str(b.category, 80, 'category'), projectId: b.projectId && /^\d+$/.test(String(b.projectId)) ? String(b.projectId) : null, amount: b.amount, alertPercent: Math.min(100, Math.max(1, Number(b.alertPercent) || 80)), note: str(b.note, 200, 'note', false) || undefined }
    ws.budgets = [...ws.budgets.filter((x) => x.id !== id), budget]
    saveWs(ws)
    log(ws, s.address, 'budget.upsert', `set budget “${budget.category}”`)
    return c.json({ workspace: ws })
  })
  app.delete('/workspaces/:id/budgets/:bid', (c) => {
    const { s, ws } = authorize(c, c.req.param('id'), 'budgets.edit')
    ws.budgets = ws.budgets.filter((b) => b.id !== c.req.param('bid'))
    saveWs(ws)
    log(ws, s.address, 'budget.remove', 'removed a budget')
    return c.json({ workspace: ws })
  })
  app.put('/workspaces/:id/templates', async (c) => {
    const { s, ws } = authorize(c, c.req.param('id'), 'templates.edit')
    const b = await c.req.json()
    if (!Array.isArray(b.recipients) || b.recipients.length === 0 || b.recipients.length > 25) throw new HttpError(400, '1–25 recipients required')
    const seen = new Set<string>()
    const recipients = b.recipients.map((r: { address: unknown; label: unknown; bps: unknown }) => {
      const a = addr(r.address, 'recipient')
      if (seen.has(a.toLowerCase())) throw new HttpError(400, 'Duplicate recipient')
      seen.add(a.toLowerCase())
      const bps = Number(r.bps)
      if (!Number.isInteger(bps) || bps <= 0 || bps > 10_000) throw new HttpError(400, 'bps must be an integer 1–10000')
      return { address: a, label: str(r.label, 80, 'label', false), bps }
    })
    if (recipients.reduce((x: number, r: { bps: number }) => x + r.bps, 0) !== 10_000) throw new HttpError(400, 'Shares must total 10000 bps')
    const id = typeof b.id === 'string' && b.id ? b.id : randomUUID()
    const t = { id, name: str(b.name, 80, 'name'), recipients, updatedAt: new Date().toISOString() }
    ws.splitTemplates = [...ws.splitTemplates.filter((x) => x.id !== id), t]
    saveWs(ws)
    log(ws, s.address, 'template.upsert', `saved split template “${t.name}”`)
    return c.json({ workspace: ws })
  })
  app.delete('/workspaces/:id/templates/:tid', (c) => {
    const { s, ws } = authorize(c, c.req.param('id'), 'templates.edit')
    ws.splitTemplates = ws.splitTemplates.filter((t) => t.id !== c.req.param('tid'))
    saveWs(ws)
    log(ws, s.address, 'template.remove', 'removed a split template')
    return c.json({ workspace: ws })
  })
  app.get('/workspaces/:id/activity', (c) => {
    const { ws } = authorize(c, c.req.param('id'), 'read')
    const rows = db.prepare('SELECT * FROM activity WHERE workspace_id = ? ORDER BY at DESC LIMIT 200').all(ws.id) as Record<string, string>[]
    return c.json({ activity: rows.map((r) => ({ id: r.id, workspaceId: r.workspace_id, actor: r.actor, action: r.action, detail: r.detail, at: r.at })) })
  })

  return app
}
