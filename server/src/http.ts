import type { IncomingMessage, ServerResponse } from 'node:http'

export function corsHeaders(req: IncomingMessage): Record<string, string> {
  const origin = process.env.PAYNOTE_CORS_ORIGIN
  const reqOrigin = req.headers.origin
  if (!origin || !reqOrigin) return {}
  if (origin !== '*' && origin !== reqOrigin) return {}
  return {
    'access-control-allow-origin': reqOrigin,
    'access-control-allow-credentials': 'true',
    'access-control-allow-headers': 'content-type,x-paynote-csrf',
    'access-control-allow-methods': 'GET,POST,OPTIONS',
    vary: 'Origin',
  }
}

export function assertSameOrigin(req: IncomingMessage): void {
  const origin = req.headers.origin
  if (!origin) return
  const allowed = process.env.PAYNOTE_CORS_ORIGIN
  if (allowed && (allowed === '*' || allowed === origin)) return
  const host = req.headers.host
  if (!host) return
  try {
    const u = new URL(origin)
    if (u.host !== host) throw new Error('Cross-site request blocked.')
  } catch (e) {
    if (e instanceof Error && e.message === 'Cross-site request blocked.') throw e
    throw new Error('Invalid request origin.')
  }
}

export function json(res: ServerResponse, status: number, body: unknown, extra: Record<string, string> = {}): void {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'referrer-policy': 'no-referrer',
    ...extra,
  })
  res.end(JSON.stringify(body))
}

export async function readJson<T>(req: IncomingMessage): Promise<T> {
  const chunks: Buffer[] = []
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim()
  if (raw.length > 5 * 1024 * 1024) {
    throw new Error('Request body too large.')
  }
  if (!raw) {
    return {} as T
  }
  return JSON.parse(raw) as T
}

export function getCookie(req: IncomingMessage, name: string): string | undefined {
  const header = req.headers.cookie
  if (!header) {
    return undefined
  }
  for (const part of header.split(';')) {
    const [key, ...rest] = part.trim().split('=')
    if (key === name) {
      return decodeURIComponent(rest.join('='))
    }
  }
  return undefined
}

export function setSessionCookie(
  res: ServerResponse,
  token: string,
  secure: boolean,
  sameSite: 'Lax' | 'None' = 'Lax',
): void {
  const attrs = [
    `paynote_session=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `SameSite=${sameSite}`,
    `Max-Age=${60 * 60 * 24 * 30}`,
  ]
  if (secure) {
    attrs.push('Secure')
  }
  res.setHeader('Set-Cookie', attrs.join('; '))
}

export function clearSessionCookie(
  res: ServerResponse,
  secure: boolean,
  sameSite: 'Lax' | 'None' = 'Lax',
): void {
  const attrs = [
    'paynote_session=',
    'Path=/',
    'HttpOnly',
    `SameSite=${sameSite}`,
    'Max-Age=0',
  ]
  if (secure) {
    attrs.push('Secure')
  }
  res.setHeader('Set-Cookie', attrs.join('; '))
}

export function isSecureRequest(req: IncomingMessage): boolean {
  const forwarded = req.headers['x-forwarded-proto']
  if (typeof forwarded === 'string') {
    return forwarded.split(',')[0]?.trim() === 'https'
  }
  return false
}
