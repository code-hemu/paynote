import { randomBytes, scryptSync, timingSafeEqual, createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'

export interface User {
  id: string
  email: string
}

function nowIso(): string {
  return new Date().toISOString()
}

function id(prefix: string): string {
  return `${prefix}_${randomBytes(16).toString('hex')}`
}

function hashPassword(password: string): string {
  const salt = randomBytes(16)
  const derived = scryptSync(password, salt, 64)
  return `scrypt$${salt.toString('base64')}$${derived.toString('base64')}`
}

function verifyPassword(password: string, stored: string): boolean {
  const [algo, saltB64, hashB64] = stored.split('$')
  if (algo !== 'scrypt' || !saltB64 || !hashB64) {
    return false
  }
  const salt = Buffer.from(saltB64, 'base64')
  const expected = Buffer.from(hashB64, 'base64')
  const actual = scryptSync(password, salt, expected.length)
  return timingSafeEqual(actual, expected)
}

function tokenHash(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

export function createUser(db: DatabaseSync, email: string, password: string): User {
  const normalized = email.trim().toLowerCase()
  if (!normalized || !normalized.includes('@')) {
    throw new Error('A valid email is required.')
  }
  if (password.length < 8 || !/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
    throw new Error('Password must be at least 8 characters and include a letter and a number.')
  }
  const now = nowIso()
  const user: User = { id: id('usr'), email: normalized }
  db.prepare(
    `INSERT INTO users (id, email, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`,
  ).run(user.id, user.email, hashPassword(password), now, now)
  return user
}

export function authenticateUser(
  db: DatabaseSync,
  email: string,
  password: string,
): User | null {
  const row = db.prepare(
    `SELECT id, email, password_hash FROM users WHERE email = ?`,
  ).get(email.trim().toLowerCase()) as
    | { id: string; email: string; password_hash: string }
    | undefined

  if (!row || !verifyPassword(password, row.password_hash)) {
    return null
  }

  return { id: row.id, email: row.email }
}

export function createSession(db: DatabaseSync, userId: string): { token: string; expiresAt: string } {
  const token = randomBytes(32).toString('base64url')
  const expiresAt = new Date(Date.now() + 1000 * 60 * 60 * 24 * 30).toISOString()
  db.prepare(
    `INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)`,
  ).run(id('sess'), userId, tokenHash(token), expiresAt, nowIso())
  return { token, expiresAt }
}

export function getSessionUser(db: DatabaseSync, token: string | undefined): User | null {
  if (!token) {
    return null
  }

  const row = db.prepare(
    `SELECT s.expires_at, u.id, u.email
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ?`,
  ).get(tokenHash(token)) as
    | { expires_at: string; id: string; email: string }
    | undefined

  if (!row) {
    return null
  }

  if (Date.parse(row.expires_at) <= Date.now()) {
    db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(tokenHash(token))
    return null
  }

  return { id: row.id, email: row.email }
}

export function deleteSession(db: DatabaseSync, token: string | undefined): void {
  if (!token) {
    return
  }
  db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(tokenHash(token))
}
