import { createHash, randomBytes } from 'node:crypto'
import type { Context } from 'hono'
import { getCookie, setCookie, deleteCookie } from 'hono/cookie'
import { getAddress, type Address, type Hex, type PublicClient } from 'viem'
import { generateSiweNonce, parseSiweMessage, validateSiweMessage } from 'viem/siwe'
import type { DB } from './db'

const COOKIE = 'fl_session'
const SESSION_TTL_S = 24 * 3600
const NONCE_TTL_S = 10 * 60

const sha = (s: string) => createHash('sha256').update(s).digest('hex')
const now = () => Math.floor(Date.now() / 1000)

export function issueNonce(db: DB): string {
  const nonce = generateSiweNonce()
  db.prepare('DELETE FROM nonces WHERE created_at < ?').run(now() - NONCE_TTL_S)
  db.prepare('INSERT INTO nonces (nonce, created_at) VALUES (?, ?)').run(nonce, now())
  return nonce
}

export interface VerifyOptions {
  allowedDomains: string[]
  host: string | undefined
  clients: Record<number, PublicClient>
}

/**
 * EIP-4361 verification: domain binding, single-use server nonce, issued/expiry window,
 * supported chain, and signature (EOA or ERC-1271/6492 smart account via the chain's RPC).
 */
export async function verifySiwe(db: DB, message: string, signature: Hex, o: VerifyOptions): Promise<{ address: Address; chainId: number; expiresAt: number }> {
  const parsed = parseSiweMessage(message)
  if (!parsed.address || !parsed.nonce || !parsed.domain || !parsed.chainId) throw new Error('Malformed SIWE message')
  const domainOk = o.allowedDomains.includes(parsed.domain) && (!o.host || o.host === parsed.domain)
  if (!domainOk) throw new Error(`SIWE domain ${parsed.domain} not allowed`)
  const row = db.prepare('SELECT nonce, created_at, used FROM nonces WHERE nonce = ?').get(parsed.nonce) as { created_at: number; used: number } | undefined
  if (!row || row.used || row.created_at < now() - NONCE_TTL_S) throw new Error('Unknown, expired or reused nonce')
  if (!parsed.expirationTime) throw new Error('SIWE message must carry an expiration time')
  if (!validateSiweMessage({ message: parsed, domain: parsed.domain, nonce: parsed.nonce, time: new Date() })) throw new Error('SIWE message is not valid at this time')
  const client = o.clients[parsed.chainId]
  if (!client) throw new Error(`Unsupported chain ${parsed.chainId}`)
  // Consume nonce before the network call so a replay cannot race it.
  const upd = db.prepare('UPDATE nonces SET used = 1 WHERE nonce = ? AND used = 0').run(parsed.nonce)
  if (upd.changes !== 1) throw new Error('Nonce already used')
  const ok = await client.verifySiweMessage({ message, signature, nonce: parsed.nonce, domain: parsed.domain })
  if (!ok) throw new Error('Invalid signature')
  return { address: getAddress(parsed.address), chainId: parsed.chainId, expiresAt: now() + SESSION_TTL_S }
}

export function createSession(c: Context, db: DB, s: { address: Address; chainId: number; expiresAt: number }) {
  const token = randomBytes(32).toString('base64url')
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now())
  db.prepare('INSERT INTO sessions (token_hash, address, chain_id, expires_at) VALUES (?, ?, ?, ?)').run(sha(token), s.address, s.chainId, s.expiresAt)
  setCookie(c, COOKIE, token, { httpOnly: true, sameSite: 'Lax', secure: new URL(c.req.url).protocol === 'https:', path: '/', maxAge: SESSION_TTL_S })
}

export function getSession(c: Context, db: DB): { address: Address; chainId: number; expiresAt: number } | null {
  const token = getCookie(c, COOKIE)
  if (!token) return null
  const row = db.prepare('SELECT address, chain_id, expires_at FROM sessions WHERE token_hash = ?').get(sha(token)) as { address: Address; chain_id: number; expires_at: number } | undefined
  if (!row || row.expires_at < now()) return null
  return { address: row.address, chainId: row.chain_id, expiresAt: row.expires_at }
}

export function destroySession(c: Context, db: DB) {
  const token = getCookie(c, COOKIE)
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha(token))
  deleteCookie(c, COOKIE, { path: '/' })
}
