import fs from 'node:fs'
import assert from 'node:assert/strict'
import { createPaynoteServer } from './index.ts'

const dbPath = './.tmp-api-integration.sqlite'
for (const f of [dbPath, dbPath + '-wal', dbPath + '-shm']) {
  try { fs.rmSync(f, { force: true }) } catch {}
}

const app = createPaynoteServer({ port: 0, dbPath })
await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', () => resolve()))
const addr = app.server.address()
const port = typeof addr === 'object' && addr ? addr.port : 0
const base = `http://127.0.0.1:${port}`

let cookie = ''
function captureCookie(res: Response) {
  const set = res.headers.get('set-cookie')
  if (set) cookie = set.split(';')[0] ?? cookie
}

async function post(path: string, body: unknown, auth = true) {
  const res = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(auth && cookie ? { cookie } : {}),
    },
    body: JSON.stringify(body),
  })
  captureCookie(res)
  return res
}

async function get(path: string, auth = true) {
  const res = await fetch(`${base}${path}`, {
    headers: { ...(auth && cookie ? { cookie } : {}) },
  })
  captureCookie(res)
  return res
}

try {
  const health = await get('/api/health', false)
  assert.equal(health.status, 200)

  const reg = await post('/api/auth/register', { email: 'owner@example.com', password: 'pass12345' }, false)
  assert.equal(reg.status, 201)
  assert.ok(cookie.includes('paynote_session='))

  const me = await get('/api/auth/me')
  assert.equal(me.status, 200)

  const initRes = await post('/api/db', { method: 'init', params: { profile: 'business' } })
  assert.equal(initRes.status, 200)
  const initPayload = await initRes.json() as any
  assert.equal(initPayload.ok, true)

  const createCustomer = await post('/api/db', { method: 'customers.create', params: { fullName: 'Asha', phone: '999' } })
  const customerPayload = await createCustomer.json() as any
  assert.equal(customerPayload.ok, true)
  const customerId = customerPayload.result.id
  assert.ok(customerId)

  const createReceipt = await post('/api/db', { method: 'receipts.create', params: { receiptType: 'rent', customerId, amountPaise: 1200, paymentMethod: 'cash', receiptDate: '2026-01-03' } })
  const receiptPayload = await createReceipt.json() as any
  assert.equal(receiptPayload.ok, true)
  assert.match(receiptPayload.result.receiptNumber, /^PN-\d{4}-\d{4}$/)

  const exportRes = await post('/api/db', { method: 'backup.export', params: undefined })
  const backupPayload = await exportRes.json() as any
  assert.equal(backupPayload.ok, true)
  assert.equal(backupPayload.result.manifest.counts.receipts, 1)

  const del = await post('/api/db', { method: 'backup.deleteAll', params: undefined })
  assert.equal((await del.json() as any).ok, true)

  const restore = await post('/api/db', { method: 'backup.restore', params: { backup: backupPayload.result, mode: 'replace' } })
  const restorePayload = await restore.json() as any
  assert.equal(restorePayload.ok, true)
  assert.equal(restorePayload.result.receipts, 1)

  console.log('api integration ok')
} finally {
  await new Promise<void>((resolve) => app.server.close(() => resolve()))
  app.db.close()
  for (const f of [dbPath, dbPath + '-wal', dbPath + '-shm']) {
    try { fs.rmSync(f, { force: true }) } catch {}
  }
}
