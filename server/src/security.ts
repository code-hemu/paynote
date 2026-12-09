import type { IncomingMessage } from 'node:http'

const hits = new Map<string, { count: number; resetAt: number }>()

export function rateLimit(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now()
  const entry = hits.get(key)
  if (!entry || entry.resetAt <= now) {
    hits.set(key, { count: 1, resetAt: now + windowMs })
    return true
  }
  if (entry.count >= limit) return false
  entry.count += 1
  return true
}

export function clientIp(req: IncomingMessage): string {
  const forwarded = req.headers['x-forwarded-for']
  const raw = typeof forwarded === 'string' ? forwarded.split(',')[0]?.trim() : ''
  return raw || req.socket.remoteAddress || 'unknown'
}

export function secureCookies(req: IncomingMessage): boolean {
  const env = process.env.PAYNOTE_SECURE_COOKIES
  if (env === 'true') return true
  if (env === 'false') return false
  const forwarded = req.headers['x-forwarded-proto']
  if (typeof forwarded === 'string') return forwarded.split(',')[0]?.trim() === 'https'
  return false
}
