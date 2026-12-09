import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'
import path from 'node:path'

const DEFAULT_DB_PATH = process.env.PAYNOTE_DB_PATH ?? './data/paynote.sqlite'

export interface ServerDb {
  db: DatabaseSync
  path: string
}

export function openServerDb(dbPath = DEFAULT_DB_PATH): ServerDb {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true })
  const db = new DatabaseSync(dbPath)
  db.exec('PRAGMA foreign_keys = ON')
  db.exec('PRAGMA journal_mode = WAL')
  db.exec('PRAGMA synchronous = NORMAL')
  migrate(db)
  return { db, path: dbPath }
}

function migrate(db: DatabaseSync): void {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    applied_at TEXT NOT NULL
  )`)

  const row = db.prepare('SELECT MAX(version) as version FROM schema_migrations').get() as
    | { version: number | bigint | null }
    | undefined
  const current = Number(row?.version ?? 0)

  const migrations: Array<{ version: number; name: string; sql: string[] }> = [
    {
      version: 1,
      name: 'initial_schema',
      sql: [
        `CREATE TABLE IF NOT EXISTS users (
          id TEXT PRIMARY KEY,
          email TEXT NOT NULL UNIQUE,
          password_hash TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )`,
        `CREATE TABLE IF NOT EXISTS sessions (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          token_hash TEXT NOT NULL UNIQUE,
          expires_at TEXT NOT NULL,
          created_at TEXT NOT NULL,
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        )`,
        `CREATE TABLE IF NOT EXISTS settings (
          workspace_id TEXT NOT NULL DEFAULT 'default',
          profile TEXT NOT NULL DEFAULT 'business',
          key TEXT NOT NULL,
          value TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          PRIMARY KEY (workspace_id, profile, key)
        )`,
        `CREATE TABLE IF NOT EXISTS customers (
          id TEXT PRIMARY KEY,
          workspace_id TEXT NOT NULL DEFAULT 'default',
          profile TEXT NOT NULL DEFAULT 'business',
          full_name TEXT NOT NULL,
          phone TEXT NOT NULL DEFAULT '',
          email TEXT,
          address TEXT,
          notes TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          deleted_at TEXT
        )`,
        `CREATE TABLE IF NOT EXISTS properties (
          id TEXT PRIMARY KEY,
          workspace_id TEXT NOT NULL DEFAULT 'default',
          profile TEXT NOT NULL DEFAULT 'business',
          name TEXT NOT NULL,
          property_type TEXT NOT NULL,
          property_number TEXT,
          address TEXT,
          description TEXT,
          notes TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          deleted_at TEXT
        )`,
        `CREATE TABLE IF NOT EXISTS receipts (
          id TEXT PRIMARY KEY,
          workspace_id TEXT NOT NULL DEFAULT 'default',
          profile TEXT NOT NULL DEFAULT 'business',
          receipt_number TEXT NOT NULL,
          receipt_type TEXT NOT NULL,
          customer_id TEXT,
          property_id TEXT,
          receipt_date TEXT NOT NULL,
          payment_period TEXT,
          amount_paise INTEGER NOT NULL CHECK (amount_paise >= 0),
          payment_method TEXT NOT NULL,
          reference_number TEXT,
          description TEXT,
          notes TEXT,
          status TEXT NOT NULL DEFAULT 'issued',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          deleted_at TEXT,
          UNIQUE (workspace_id, profile, receipt_number)
        )`,
        `CREATE TABLE IF NOT EXISTS receipt_details (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          receipt_id TEXT NOT NULL,
          field_key TEXT NOT NULL,
          field_value TEXT NOT NULL,
          UNIQUE (receipt_id, field_key),
          FOREIGN KEY (receipt_id) REFERENCES receipts(id) ON DELETE CASCADE
        )`,
        `CREATE TABLE IF NOT EXISTS receipt_items (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          receipt_id TEXT NOT NULL,
          sort_order INTEGER NOT NULL DEFAULT 0,
          description TEXT NOT NULL,
          quantity REAL NOT NULL,
          rate_paise INTEGER NOT NULL,
          discount_paise INTEGER NOT NULL DEFAULT 0,
          line_total_paise INTEGER NOT NULL,
          FOREIGN KEY (receipt_id) REFERENCES receipts(id) ON DELETE CASCADE
        )`,
        `CREATE TABLE IF NOT EXISTS receipt_sequences (
          workspace_id TEXT NOT NULL DEFAULT 'default',
          profile TEXT NOT NULL DEFAULT 'business',
          year INTEGER NOT NULL,
          prefix TEXT NOT NULL DEFAULT 'PN',
          next_number INTEGER NOT NULL DEFAULT 1,
          updated_at TEXT NOT NULL,
          PRIMARY KEY (workspace_id, profile, year)
        )`,
        `CREATE TABLE IF NOT EXISTS change_log (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          workspace_id TEXT NOT NULL DEFAULT 'default',
          entity_type TEXT NOT NULL,
          entity_id TEXT NOT NULL,
          operation TEXT NOT NULL,
          revision INTEGER NOT NULL,
          updated_at TEXT NOT NULL,
          payload_json TEXT
        )`,
        'CREATE INDEX IF NOT EXISTS idx_change_log_workspace_revision ON change_log(workspace_id, revision)',
        'CREATE INDEX IF NOT EXISTS idx_receipts_workspace_updated ON receipts(workspace_id, updated_at)',
      ],
    },
  ]

  for (const migration of migrations) {
    if (migration.version <= current) {
      continue
    }

    db.exec('BEGIN IMMEDIATE')
    try {
      for (const sql of migration.sql) {
        db.exec(sql)
      }
      db.prepare(
        `INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)`,
      ).run(migration.version, migration.name, new Date().toISOString())
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
}
