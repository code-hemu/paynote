import fs from 'node:fs'
import { openServerDb } from './db.ts'
import { ServerStore } from './store.ts'

const p = './.tmp-server-smoke.sqlite'
for (const f of [p, p + '-wal', p + '-shm']) {
  try { fs.rmSync(f, { force: true }) } catch {}
}

const opened = openServerDb(p)
const store = new ServerStore(opened.db, p)
store.init('business')
const customer = store.createCustomer({ fullName: 'Smoke Customer', phone: '123' }) as any
const receipt = store.createReceipt({ receiptType: 'rent', customerId: customer.id, amountPaise: 5000, paymentMethod: 'cash', receiptDate: '2026-01-02' }) as any
const backup = store.exportBackup() as any
store.deleteAllData()
const restored = store.restoreBackup(backup, 'replace') as any
if (!receipt.receiptNumber || restored.receipts !== 1) {
  throw new Error('Smoke test failed')
}
opened.db.close()
for (const f of [p, p + '-wal', p + '-shm']) {
  try { fs.rmSync(f, { force: true }) } catch {}
}
console.log('server smoke ok')
