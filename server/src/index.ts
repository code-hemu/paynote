import { createServer } from 'node:http'
import { openServerDb } from './db.ts'
import { ServerStore } from './store.ts'
import { startBackupScheduler } from './backup-scheduler.ts'
import {
  authenticateUser,
  createSession,
  createUser,
  deleteSession,
  getSessionUser,
} from './auth.ts'
import {
  assertSameOrigin,
  clearSessionCookie,
  corsHeaders,
  getCookie,
  isSecureRequest,
  json,
  readJson,
  setSessionCookie,
} from './http.ts'
import { clientIp, rateLimit, secureCookies } from './security.ts'

export function createPaynoteServer(options: { port?: number; dbPath?: string } = {}) {
const port = options.port ?? Number(process.env.PORT ?? 8787)
const opened = openServerDb(options.dbPath)
const db = opened.db
const store = new ServerStore(db, opened.path)

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`)
    const method = req.method ?? 'GET'
    const cors = corsHeaders(req)
    const send = (status: number, body: unknown) => json(res, status, body, cors)
    if (method === 'OPTIONS') {
      res.writeHead(204, { ...cors, 'access-control-max-age': '86400' })
      res.end()
      return
    }
    if (method === 'POST') {
      assertSameOrigin(req)
    }
    const crossSite = Boolean(process.env.PAYNOTE_CORS_ORIGIN)
    const secure = secureCookies(req) || crossSite
    const sameSite = crossSite ? 'None' : 'Lax'
    const ip = clientIp(req)
    const token = getCookie(req, 'paynote_session')
    const user = getSessionUser(db, token)

    if (method === 'GET' && url.pathname === '/api/health') {
      send( 200, { ok: true, service: 'paynote-server' })
      return
    }

    if (method === 'POST' && url.pathname === '/api/auth/register') {
      if (!rateLimit(`register:${ip}`, 10, 60 * 60 * 1000)) {
        send( 429, { ok: false, error: 'Too many registration attempts. Try again later.' })
        return
      }
      const body = await readJson<{ email?: string; password?: string }>(req)
      const created = createUser(db, body.email ?? '', body.password ?? '')
      const session = createSession(db, created.id)
      setSessionCookie(res, session.token, secure, sameSite)
      send( 201, { ok: true, user: created })
      return
    }

    if (method === 'POST' && url.pathname === '/api/auth/login') {
      if (!rateLimit(`login:${ip}`, 20, 10 * 60 * 1000)) {
        send( 429, { ok: false, error: 'Too many login attempts. Try again later.' })
        return
      }
      const body = await readJson<{ email?: string; password?: string }>(req)
      const authed = authenticateUser(db, body.email ?? '', body.password ?? '')
      if (!authed) {
        send( 401, { ok: false, error: 'Invalid email or password.' })
        return
      }
      const session = createSession(db, authed.id)
      setSessionCookie(res, session.token, secure, sameSite)
      send( 200, { ok: true, user: authed })
      return
    }

    if (method === 'POST' && url.pathname === '/api/auth/logout') {
      deleteSession(db, token)
      clearSessionCookie(res, secure, sameSite)
      send( 200, { ok: true })
      return
    }

    if (method === 'GET' && url.pathname === '/api/auth/me') {
      if (!user) {
        send( 401, { ok: false, error: 'Not signed in.' })
        return
      }
      send( 200, { ok: true, user })
      return
    }

    if (url.pathname.startsWith('/api/') && !user) {
      send( 401, { ok: false, error: 'Authentication required.' })
      return
    }

    if (method === 'POST' && url.pathname === '/api/db') {
      const body = await readJson<{ method?: string; params?: any }>(req)
      const name = body.method ?? ''
      const params = body.params

      const result = await dispatchDb(store, name, params)
      send( 200, { ok: true, result })
      return
    }

    if (method === 'GET' && url.pathname === '/api/sync/pull') {
      const since = Number(url.searchParams.get('since') ?? '0')
      const rows = db.prepare(
        `SELECT id, entity_type, entity_id, operation, revision, updated_at, payload_json
         FROM change_log
         WHERE workspace_id = ? AND revision > ?
         ORDER BY revision ASC
         LIMIT 500`,
      ).all('default', Number.isFinite(since) ? since : 0)
      send( 200, { ok: true, changes: rows })
      return
    }

    if (method === 'POST' && url.pathname === '/api/admin/backup') {
      const backupDir = process.env.PAYNOTE_BACKUP_DIR
      if (!backupDir) {
        send(400, { ok: false, error: 'PAYNOTE_BACKUP_DIR is not configured.' })
        return
      }
      const result = store.backupDatabaseSnapshot(backupDir)
      send(200, { ok: true, ...result })
      return
    }

    send( 404, { ok: false, error: 'Not found' })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Internal server error'
    send( 400, { ok: false, error: { name: 'Error', code: 'BAD_REQUEST', message } })
  }
})

async function dispatchDb(store: ServerStore, method: string, params: any): Promise<unknown> {
  switch (method) {
    case 'init':
      return store.init(params?.profile)
    case 'health':
      return store.health()
    case 'close':
      return null
    case 'settings.list':
      return store.listSettings()
    case 'settings.set':
      return store.setSettings(params?.values ?? {})
    case 'customers.list':
      return store.listCustomers(params)
    case 'customers.get':
      return store.getCustomer(params?.id)
    case 'customers.detail':
      return store.getCustomerDetail(params?.id)
    case 'customers.nameTaken':
      return store.isCustomerNameTaken(params?.name, params?.excludeId)
    case 'customers.create':
      return store.createCustomer(params)
    case 'customers.update':
      return store.updateCustomer(params?.id, params?.input)
    case 'customers.delete':
      return store.deleteCustomer(params?.id)
    case 'properties.list':
      return store.listProperties(params)
    case 'properties.get':
      return store.getProperty(params?.id)
    case 'properties.detail':
      return store.getPropertyDetail(params?.id)
    case 'properties.create':
      return store.createProperty(params)
    case 'properties.update':
      return store.updateProperty(params?.id, params?.input)
    case 'properties.delete':
      return store.deleteProperty(params?.id)
    case 'receipts.list':
      return store.listReceipts(params)
    case 'receipts.get':
      return store.getReceipt(params?.id)
    case 'receipts.create':
      return store.createReceipt(params)
    case 'receipts.update':
      return store.updateReceipt(params?.id, params?.input)
    case 'receipts.delete':
      return store.deleteReceipt(params?.id)
    case 'reports.summary':
      return store.getReportSummary(params)
    case 'backup.export':
      return store.exportBackup()
    case 'backup.restore':
      return store.restoreBackup(params?.backup, params?.mode)
    case 'backup.deleteAll':
      return store.deleteAllData()
    default:
      throw new Error(`Server method not implemented: ${method}`)
  }
}

  const backupDir = process.env.PAYNOTE_BACKUP_DIR
  const backupIntervalHours = Number(process.env.PAYNOTE_BACKUP_INTERVAL_HOURS ?? '24')
  const backupRetain = Number(process.env.PAYNOTE_BACKUP_RETAIN ?? '14')
  if (backupDir) {
    startBackupScheduler(store, {
      dir: backupDir,
      intervalMs: Math.max(1, backupIntervalHours) * 60 * 60 * 1000,
      retain: Math.max(1, backupRetain),
    })
  }

  return { server, db, store, port, path: opened.path }
}

if (process.argv[1] && (process.argv[1].endsWith('index.ts') || process.argv[1].endsWith('index.js'))) {
  const { server, port } = createPaynoteServer()
  server.listen(port, '0.0.0.0', () => {
    console.log(`PayNote server listening on :${port}`)
  })
}
