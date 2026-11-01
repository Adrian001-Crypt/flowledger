import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

export type DB = DatabaseSync

export function openDb(file = process.env.FLOWLEDGER_DB ?? resolve(import.meta.dirname, '../data/flowledger.sqlite')): DB {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true })
  const db = new DatabaseSync(file)
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS nonces (nonce TEXT PRIMARY KEY, created_at INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, address TEXT NOT NULL, chain_id INTEGER NOT NULL, expires_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS workspaces (id TEXT PRIMARY KEY, data TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS activity (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, detail TEXT NOT NULL, at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS activity_ws ON activity(workspace_id, at);
    CREATE TABLE IF NOT EXISTS blobs (hash TEXT PRIMARY KEY, content TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS events (
      chain_id INTEGER NOT NULL, tx_hash TEXT NOT NULL, log_index INTEGER NOT NULL,
      block_number INTEGER NOT NULL, block_hash TEXT, timestamp INTEGER NOT NULL,
      contract TEXT NOT NULL, name TEXT NOT NULL, args TEXT NOT NULL,
      PRIMARY KEY (chain_id, tx_hash, log_index)
    );
    CREATE INDEX IF NOT EXISTS events_block ON events(chain_id, block_number, log_index);
    CREATE TABLE IF NOT EXISTS sync_state (
      chain_id INTEGER PRIMARY KEY, deployment_key TEXT NOT NULL, cursor INTEGER NOT NULL, cursor_hash TEXT,
      tracked TEXT NOT NULL DEFAULT '[]', last_sync_at TEXT, last_error TEXT
    );
  `)
  return db
}
