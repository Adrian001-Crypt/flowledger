import { describe, expect, it, vi } from 'vitest'
import { createPublicClient, custom, type PublicClient } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { createSiweMessage } from 'viem/siwe'
import { localAnvil } from '../src/shared/chains'
import { hashJson } from '../src/shared/hash'
import { createApp } from './app'
import type { Indexer } from './indexer'
import { openDb } from './db'

// Offline client: EOA signatures verify locally; any RPC call fails loudly.
const offline = createPublicClient({ chain: localAnvil, transport: custom({ request: async () => { throw new Error('no rpc in tests') } }) }) as PublicClient

function setup(extra: Partial<Parameters<typeof createApp>[0]> = {}) {
  const db = openDb(':memory:')
  const app = createApp({ db, indexers: [], clients: { 31337: offline }, allowedDomains: ['localhost:5173'], version: 'test', ...extra })
  const call = async (path: string, init: RequestInit & { cookie?: string; contentType?: string } = {}) => {
    const headers: Record<string, string> = { host: 'localhost:5173', 'content-type': init.contentType ?? 'application/json' }
    if (init.cookie) headers.cookie = init.cookie
    const res = await app.request(`http://localhost:5173/api${path}`, { ...init, headers })
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: res.status, body: (await res.json()) as any, cookie: res.headers.get('set-cookie')?.split(';')[0] }
  }
  return { call }
}

async function login(call: ReturnType<typeof setup>['call'], pk = generatePrivateKey(), overrides: Partial<Parameters<typeof createSiweMessage>[0]> = {}) {
  const account = privateKeyToAccount(pk)
  const { body } = await call('/auth/nonce')
  const message = createSiweMessage({ domain: 'localhost:5173', address: account.address, uri: 'http://localhost:5173', version: '1', chainId: 31337, nonce: body.nonce, issuedAt: new Date(), expirationTime: new Date(Date.now() + 600_000), ...overrides })
  const signature = await account.signMessage({ message })
  const res = await call('/auth/verify', { method: 'POST', body: JSON.stringify({ message, signature }) })
  return { res, account, message, signature }
}

describe('SIWE auth', () => {
  it('logs in with a valid signature and rejects nonce replay', async () => {
    const { call } = setup()
    const { res, message, signature } = await login(call)
    expect(res.status).toBe(200)
    expect(res.cookie).toMatch(/^fl_session=/)
    const me = await call('/auth/me', { cookie: res.cookie })
    expect(me.status).toBe(200)
    const replay = await call('/auth/verify', { method: 'POST', body: JSON.stringify({ message, signature }) })
    expect(replay.status).toBe(401)
    expect(replay.body.error).toMatch(/nonce/i)
  })
  it('rejects wrong domain, missing expiry and expired messages', async () => {
    const { call } = setup()
    expect((await login(call, undefined, { domain: 'evil.example' })).res.status).toBe(401)
    expect((await login(call, undefined, { expirationTime: undefined })).res.status).toBe(401)
    expect((await login(call, undefined, { issuedAt: new Date(Date.now() - 3_600_000), expirationTime: new Date(Date.now() - 60_000) })).res.status).toBe(401)
  })
  it('rejects a signature from a different key', async () => {
    const { call } = setup()
    const a = privateKeyToAccount(generatePrivateKey())
    const b = privateKeyToAccount(generatePrivateKey())
    const { body } = await call('/auth/nonce')
    const message = createSiweMessage({ domain: 'localhost:5173', address: a.address, uri: 'http://localhost:5173', version: '1', chainId: 31337, nonce: body.nonce, expirationTime: new Date(Date.now() + 600_000) })
    const res = await call('/auth/verify', { method: 'POST', body: JSON.stringify({ message, signature: await b.signMessage({ message }) }) })
    expect(res.status).toBe(401)
  })
  it('requires a session for workspaces', async () => {
    const { call } = setup()
    expect((await call('/workspaces')).status).toBe(401)
  })
})

describe('workspace roles (app layer only)', () => {
  it('owner manages members; viewer cannot edit; last owner protected', async () => {
    const { call } = setup()
    const owner = await login(call)
    const viewer = await login(call)
    const created = await call('/workspaces', { method: 'POST', cookie: owner.res.cookie, body: JSON.stringify({ name: 'Studio', description: '', memberName: 'Owner' }) })
    expect(created.status).toBe(200)
    const id = created.body.workspace.id
    const add = await call(`/workspaces/${id}/members`, { method: 'PUT', cookie: owner.res.cookie, body: JSON.stringify({ address: viewer.account.address, name: 'Viewer', role: 'viewer' }) })
    expect(add.status).toBe(200)
    const denied = await call(`/workspaces/${id}/budgets`, { method: 'PUT', cookie: viewer.res.cookie, body: JSON.stringify({ category: 'x', amount: '1000000' }) })
    expect(denied.status).toBe(403)
    const demote = await call(`/workspaces/${id}/members`, { method: 'PUT', cookie: owner.res.cookie, body: JSON.stringify({ address: owner.account.address, name: 'Owner', role: 'viewer' }) })
    expect(demote.status).toBe(400)
    const stranger = await login(call)
    expect((await call(`/workspaces/${id}`, { cookie: stranger.res.cookie })).status).toBe(403)
  })
  it('validates split templates (100%, no duplicates)', async () => {
    const { call } = setup()
    const owner = await login(call)
    const id = (await call('/workspaces', { method: 'POST', cookie: owner.res.cookie, body: JSON.stringify({ name: 'S', memberName: 'O' }) })).body.workspace.id
    const a = privateKeyToAccount(generatePrivateKey()).address
    const bad = await call(`/workspaces/${id}/templates`, { method: 'PUT', cookie: owner.res.cookie, body: JSON.stringify({ name: 't', recipients: [{ address: a, bps: 5000 }, { address: a, bps: 5000 }] }) })
    expect(bad.status).toBe(400)
    const under = await call(`/workspaces/${id}/templates`, { method: 'PUT', cookie: owner.res.cookie, body: JSON.stringify({ name: 't', recipients: [{ address: a, bps: 9999 }] }) })
    expect(under.status).toBe(400)
  })
})

describe('content-addressed blobs', () => {
  it('stores by canonical hash and serves the same content', async () => {
    const { call } = setup()
    const content = { kind: 'flowledger.project/v1', name: 'X', milestones: [{ title: 'a' }], description: '' }
    const put = await call('/blobs', { method: 'POST', body: JSON.stringify({ content }) })
    expect(put.body.hash).toBe(hashJson(content).toLowerCase())
    const get = await call(`/blobs?hashes=${put.body.hash}`)
    expect(hashJson(get.body.blobs[put.body.hash])).toBe(hashJson(content))
  })
  it('rejects non-JSON mutations (CSRF guard)', async () => {
    const { call } = setup()
    const form = await call('/blobs', { method: 'POST', body: 'content=x', contentType: 'application/x-www-form-urlencoded' })
    expect(form.status).toBe(400)
    const malformed = await call('/blobs', { method: 'POST', body: '{not json' })
    expect(malformed.status).toBe(400)
  })
})

describe('blob structure validation', () => {
  it('rejects a well-hashed but malformed project (no milestones) and unknown kinds', async () => {
    const { call } = setup()
    const bad = await call('/blobs', { method: 'POST', body: JSON.stringify({ content: { kind: 'flowledger.project/v1', name: 'Malformed', description: 'No milestones array' } }) })
    expect(bad.status).toBe(400)
    const unknown = await call('/blobs', { method: 'POST', body: JSON.stringify({ content: { kind: 'something/v1' } }) })
    expect(unknown.status).toBe(400)
    // Inherited Object.prototype names are not supported kinds either.
    for (const kind of ['toString', '__proto__', 'constructor', 'hasOwnProperty']) {
      expect((await call('/blobs', { method: 'POST', body: JSON.stringify({ content: { kind } }) })).status).toBe(400)
    }
    expect((await call('/blobs', { method: 'POST', body: '{not json' })).status).toBe(400)
    const badLink = await call('/blobs', {
      method: 'POST',
      body: JSON.stringify({ content: { kind: 'flowledger.delivery/v1', projectId: '1', milestoneIndex: 0, note: 'x', links: ['javascript:alert(1)'], submittedBy: privateKeyToAccount(generatePrivateKey()).address, nonce: 'n' } }),
    })
    expect(badLink.status).toBe(400)
  })
  it('rejects oversized bodies before parsing', async () => {
    const { call } = setup()
    const res = await call('/blobs', { method: 'POST', body: JSON.stringify({ content: { kind: 'flowledger.memo/v1', title: 'x', note: 'y'.repeat(30_000) } }) })
    expect(res.status).toBe(413)
  })
  it('reports truncation instead of silently dropping hashes', async () => {
    const { call } = setup()
    const hashes = Array.from({ length: 201 }, (_, i) => `0x${i.toString(16).padStart(64, '0')}`)
    const res = await call(`/blobs?hashes=${hashes.join(',')}`)
    expect(res.body.truncated).toBe(true)
    expect((await call(`/blobs?hashes=${hashes.slice(0, 200).join(',')}`)).body.truncated).toBe(false)
  })
})

describe('indexer resync permissions', () => {
  const fakeIndexer = (key: string, chainId: number) => ({ cfg: { key }, chainId, reset: vi.fn(), status: () => ({ chainId }) }) as unknown as Indexer & { reset: ReturnType<typeof vi.fn> }

  it('a self-created workspace owner cannot reset a live indexer; an operator can, with a cooldown', async () => {
    const live = fakeIndexer('arc-mainnet', 5042)
    const operatorPk = generatePrivateKey()
    const { call } = setup({ indexers: [live], adminAddresses: [privateKeyToAccount(operatorPk).address] })
    const user = await login(call)
    await call('/workspaces', { method: 'POST', cookie: user.res.cookie, body: JSON.stringify({ name: 'Mine', memberName: 'Me' }) })
    const denied = await call('/indexer/resync', { method: 'POST', cookie: user.res.cookie, body: JSON.stringify({ chainId: 5042 }) })
    expect(denied.status).toBe(403)
    expect(live.reset).not.toHaveBeenCalled()

    const op = await login(call, operatorPk)
    expect((await call('/indexer/resync', { method: 'POST', cookie: op.res.cookie, body: JSON.stringify({ chainId: 5042 }) })).status).toBe(200)
    expect((await call('/indexer/resync', { method: 'POST', cookie: op.res.cookie, body: JSON.stringify({ chainId: 5042 }) })).status).toBe(429)
    expect(live.reset).toHaveBeenCalledTimes(1)
  })
  it('any signed-in user may reset the local dev indexer', async () => {
    const local = fakeIndexer('local', 31337)
    const { call } = setup({ indexers: [local] })
    const user = await login(call)
    expect((await call('/indexer/resync', { method: 'POST', cookie: user.res.cookie, body: JSON.stringify({ chainId: 31337 }) })).status).toBe(200)
  })
})
