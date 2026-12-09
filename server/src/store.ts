import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'

import { SqliteShim } from './sqlite-shim.ts'

export type Profile = 'business' | 'individual'

export interface DbInitResult {
  schemaVersion: number
  recordCount: number
  databasePath: string
  storageType: string
}

function nowIso() {
  return new Date().toISOString()
}

function fnv1aHex(value: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

function backupChecksum(data: any): string {
  return fnv1aHex(JSON.stringify({
    customers: data.customers,
    properties: data.properties,
    receipts: data.receipts,
    receiptCsv: data.receiptCsv,
    settings: data.settings,
    sequences: data.sequences,
  }))
}

export class ServerStore {
  private readonly db: SqliteShim
  private readonly dbPath: string
  private profile: Profile = 'business'

  constructor(raw: DatabaseSync, dbPath: string) {
    this.db = new SqliteShim(raw)
    this.dbPath = dbPath
  }

  init(profile?: Profile): DbInitResult {
    if (profile === 'business' || profile === 'individual') this.profile = profile
    this.ensureSettings(this.profile)
    return this.info()
  }

  health() {
    return { ...this.info(), usageBytes: 0, quotaBytes: null, persistent: true }
  }

  getProfile(): Profile {
    return this.profile
  }

  private ensureSettings(profile: Profile) {
    const now = nowIso()
    const defaults: Array<[string, string]> = [
      ['profile.type', profile],
      ['business.name', ''],
      ['receipt.prefix', 'PN'],
      ['receipt.timezone', 'Asia/Kolkata'],
    ]
    for (const [key, value] of defaults) {
      this.db.exec(
        `INSERT INTO settings (workspace_id, profile, key, value, updated_at)
         VALUES ('default', ?, ?, ?, ?)
         ON CONFLICT(workspace_id, profile, key) DO NOTHING`,
        { bind: [profile, key, value, now] },
      )
    }
  }

  private info(): DbInitResult {
    const count = Number(
      this.db.selectValue(
        `SELECT
          (SELECT COUNT(*) FROM customers WHERE workspace_id='default' AND profile=? AND deleted_at IS NULL) +
          (SELECT COUNT(*) FROM properties WHERE workspace_id='default' AND profile=? AND deleted_at IS NULL) +
          (SELECT COUNT(*) FROM receipts WHERE workspace_id='default' AND profile=? AND deleted_at IS NULL)`,
        [this.profile, this.profile, this.profile],
      ) ?? 0,
    )
    const version = Number(
      this.db.selectValue('SELECT MAX(version) FROM schema_migrations') ?? 0,
    )
    return {
      schemaVersion: version,
      recordCount: count,
      databasePath: this.dbPath,
      storageType: 'SQLite (server)',
    }
  }

  listSettings() {
    return this.db.selectObjects(
      `SELECT key, value, updated_at as updatedAt FROM settings
       WHERE workspace_id='default' AND profile=? ORDER BY key ASC`,
      [this.profile],
    )
  }

  setSettings(values: Record<string, string>) {
    return this.db.transaction('IMMEDIATE', () => {
      const now = nowIso()
      for (const [key, value] of Object.entries(values)) {
        this.db.exec(
          `INSERT INTO settings (workspace_id, profile, key, value, updated_at)
           VALUES ('default', ?, ?, ?, ?)
           ON CONFLICT(workspace_id, profile, key)
           DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at`,
          { bind: [this.profile, key, String(value), now] },
        )
      }
      return this.listSettings()
    })
  }

  listCustomers(options: any = {}) {
    const limit = Math.min(Math.max(Number(options.limit ?? 50), 1), 200)
    const offset = Math.max(Number(options.offset ?? 0), 0)
    const search = typeof options.search === 'string' ? options.search.trim() : ''
    const where = ["workspace_id='default'", 'profile=?', 'deleted_at IS NULL']
    const bind: unknown[] = [this.profile]
    if (search) {
      const p = `%${search}%`
      where.push('(full_name LIKE ? OR phone LIKE ? OR email LIKE ?)')
      bind.push(p, p, p)
    }
    const whereSql = `WHERE ${where.join(' AND ')}`
    const total = Number(this.db.selectValue(`SELECT COUNT(*) FROM customers ${whereSql}`, bind) ?? 0)
    const items = this.db.selectObjects(
      `SELECT id, full_name as fullName, phone, email, address, notes, created_at as createdAt, updated_at as updatedAt
       FROM customers ${whereSql} ORDER BY full_name COLLATE NOCASE ASC LIMIT ? OFFSET ?`,
      [...bind, limit, offset],
    )
    return { items, total, limit, offset }
  }

  createCustomer(input: any) {
    const now = nowIso()
    const id = randomUUID()
    const fullName = String(input.fullName ?? '').trim()
    if (!fullName) throw new Error('Customer name is required.')
    this.db.exec(
      `INSERT INTO customers (id, workspace_id, profile, full_name, phone, email, address, notes, created_at, updated_at)
       VALUES (?, 'default', ?, ?, ?, ?, ?, ?, ?, ?)`,
      { bind: [id, this.profile, fullName, String(input.phone ?? ''), input.email ?? null, input.address ?? null, input.notes ?? null, now, now] },
    )
    return this.getCustomer(id)
  }

  getCustomer(id: string) {
    const row = this.db.selectObject(
      `SELECT id, full_name as fullName, phone, email, address, notes, created_at as createdAt, updated_at as updatedAt
       FROM customers WHERE workspace_id='default' AND profile=? AND id=? AND deleted_at IS NULL`,
      [this.profile, id],
    )
    if (!row) throw new Error('Customer not found.')
    return row
  }

  updateCustomer(id: string, input: any) {
    this.getCustomer(id)
    const now = nowIso()
    const fullName = String(input.fullName ?? '').trim()
    if (!fullName) throw new Error('Customer name is required.')
    this.db.exec(
      `UPDATE customers SET full_name=?, phone=?, email=?, address=?, notes=?, updated_at=?
       WHERE workspace_id='default' AND profile=? AND id=?`,
      { bind: [fullName, String(input.phone ?? ''), input.email ?? null, input.address ?? null, input.notes ?? null, now, this.profile, id] },
    )
    return this.getCustomer(id)
  }

  deleteCustomer(id: string) {
    this.getCustomer(id)
    const used = Number(this.db.selectValue(`SELECT COUNT(*) FROM receipts WHERE workspace_id='default' AND profile=? AND customer_id=? AND deleted_at IS NULL`, [this.profile, id]) ?? 0)
    if (used > 0) throw new Error('This customer has receipts and cannot be deleted.')
    this.db.exec(`DELETE FROM customers WHERE workspace_id='default' AND profile=? AND id=?`, { bind: [this.profile, id] })
    return null
  }

  getCustomerDetail(id: string) {
    const customer = this.getCustomer(id)
    const recentReceipts = this.db.selectObjects(
      `SELECT r.id, r.receipt_number as receiptNumber, r.receipt_type as receiptType, r.customer_id as customerId,
              c.full_name as customerName, r.property_id as propertyId, p.name as propertyName,
              r.receipt_date as receiptDate, r.payment_period as paymentPeriod, r.amount_paise as amountPaise,
              r.payment_method as paymentMethod, r.status, r.reference_number as referenceNumber,
              r.description, r.notes, r.created_at as createdAt, r.updated_at as updatedAt
       FROM receipts r
       LEFT JOIN customers c ON c.id=r.customer_id
       LEFT JOIN properties p ON p.id=r.property_id
       WHERE r.workspace_id='default' AND r.profile=? AND r.customer_id=? AND r.deleted_at IS NULL
       ORDER BY r.receipt_date DESC LIMIT 20`,
      [this.profile, id],
    )
    const totals = this.db.selectObject(
      `SELECT COUNT(*) as receiptCount, COALESCE(SUM(amount_paise),0) as totalPaise
       FROM receipts WHERE workspace_id='default' AND profile=? AND customer_id=? AND deleted_at IS NULL`,
      [this.profile, id],
    ) as any
    return { customer, receiptCount: Number(totals?.receiptCount ?? 0), totalPaise: Number(totals?.totalPaise ?? 0), recentReceipts }
  }

  isCustomerNameTaken(name: string, excludeId?: string | null) {
    const row = excludeId
      ? this.db.selectValue(`SELECT 1 FROM customers WHERE workspace_id='default' AND profile=? AND full_name = ? COLLATE NOCASE AND id <> ? AND deleted_at IS NULL`, [this.profile, String(name).trim(), excludeId])
      : this.db.selectValue(`SELECT 1 FROM customers WHERE workspace_id='default' AND profile=? AND full_name = ? COLLATE NOCASE AND deleted_at IS NULL`, [this.profile, String(name).trim()])
    return row !== undefined && row !== null
  }

  listProperties(options: any = {}) {
    const limit = Math.min(Math.max(Number(options.limit ?? 50), 1), 200)
    const offset = Math.max(Number(options.offset ?? 0), 0)
    const search = typeof options.search === 'string' ? options.search.trim() : ''
    const where = ["workspace_id='default'", 'profile=?', 'deleted_at IS NULL']
    const bind: unknown[] = [this.profile]
    if (search) {
      const p = `%${search}%`
      where.push('(name LIKE ? OR property_number LIKE ? OR address LIKE ?)')
      bind.push(p, p, p)
    }
    if (options.propertyType) { where.push('property_type=?'); bind.push(options.propertyType) }
    const whereSql = `WHERE ${where.join(' AND ')}`
    const total = Number(this.db.selectValue(`SELECT COUNT(*) FROM properties ${whereSql}`, bind) ?? 0)
    const items = this.db.selectObjects(
      `SELECT id, name, property_type as propertyType, property_number as propertyNumber, address, description, notes, created_at as createdAt, updated_at as updatedAt
       FROM properties ${whereSql} ORDER BY name COLLATE NOCASE ASC LIMIT ? OFFSET ?`,
      [...bind, limit, offset],
    )
    return { items, total, limit, offset }
  }

  createProperty(input: any) {
    const now = nowIso()
    const id = randomUUID()
    const name = String(input.name ?? '').trim()
    if (!name) throw new Error('Property name is required.')
    const propertyType = String(input.propertyType ?? 'other')
    this.db.exec(
      `INSERT INTO properties (id, workspace_id, profile, name, property_type, property_number, address, description, notes, created_at, updated_at)
       VALUES (?, 'default', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      { bind: [id, this.profile, name, propertyType, input.propertyNumber ?? null, input.address ?? null, input.description ?? null, input.notes ?? null, now, now] },
    )
    return this.getProperty(id)
  }

  getProperty(id: string) {
    const row = this.db.selectObject(
      `SELECT id, name, property_type as propertyType, property_number as propertyNumber, address, description, notes, created_at as createdAt, updated_at as updatedAt
       FROM properties WHERE workspace_id='default' AND profile=? AND id=? AND deleted_at IS NULL`,
      [this.profile, id],
    )
    if (!row) throw new Error('Property not found.')
    return row
  }

  updateProperty(id: string, input: any) {
    this.getProperty(id)
    const now = nowIso()
    const name = String(input.name ?? '').trim()
    if (!name) throw new Error('Property name is required.')
    const propertyType = String(input.propertyType ?? 'other')
    this.db.exec(
      `UPDATE properties SET name=?, property_type=?, property_number=?, address=?, description=?, notes=?, updated_at=?
       WHERE workspace_id='default' AND profile=? AND id=?`,
      { bind: [name, propertyType, input.propertyNumber ?? null, input.address ?? null, input.description ?? null, input.notes ?? null, now, this.profile, id] },
    )
    return this.getProperty(id)
  }

  deleteProperty(id: string) {
    this.getProperty(id)
    const used = Number(this.db.selectValue(`SELECT COUNT(*) FROM receipts WHERE workspace_id='default' AND profile=? AND property_id=? AND deleted_at IS NULL`, [this.profile, id]) ?? 0)
    if (used > 0) throw new Error('This property has receipts and cannot be deleted.')
    this.db.exec(`DELETE FROM properties WHERE workspace_id='default' AND profile=? AND id=?`, { bind: [this.profile, id] })
    return null
  }

  getPropertyDetail(id: string) {
    const property = this.getProperty(id)
    const totals = this.db.selectObject(
      `SELECT COUNT(*) as receiptCount, COALESCE(SUM(amount_paise),0) as totalPaise
       FROM receipts WHERE workspace_id='default' AND profile=? AND property_id=? AND deleted_at IS NULL`,
      [this.profile, id],
    ) as any
    const recentReceipts = this.db.selectObjects(
      `SELECT r.id, r.receipt_number as receiptNumber, r.receipt_type as receiptType, r.customer_id as customerId,
              c.full_name as customerName, r.property_id as propertyId, p.name as propertyName,
              r.receipt_date as receiptDate, r.payment_period as paymentPeriod, r.amount_paise as amountPaise,
              r.payment_method as paymentMethod, r.status, r.reference_number as referenceNumber,
              r.description, r.notes, r.created_at as createdAt, r.updated_at as updatedAt
       FROM receipts r
       LEFT JOIN customers c ON c.id=r.customer_id
       LEFT JOIN properties p ON p.id=r.property_id
       WHERE r.workspace_id='default' AND r.profile=? AND r.property_id=? AND r.deleted_at IS NULL
       ORDER BY r.receipt_date DESC LIMIT 20`,
      [this.profile, id],
    )
    const customers = this.db.selectObjects(
      `SELECT c.id, c.full_name as fullName, COUNT(r.id) as receiptCount, COALESCE(SUM(r.amount_paise),0) as totalPaise
       FROM receipts r JOIN customers c ON c.id=r.customer_id
       WHERE r.workspace_id='default' AND r.profile=? AND r.property_id=? AND r.deleted_at IS NULL
       GROUP BY c.id, c.full_name ORDER BY receiptCount DESC, c.full_name ASC`,
      [this.profile, id],
    )
    return { property, receiptCount: Number(totals?.receiptCount ?? 0), totalPaise: Number(totals?.totalPaise ?? 0), customers, recentReceipts }
  }

  listReceipts(options: any = {}) {
    const limit = Math.min(Math.max(Number(options.limit ?? 50), 1), 200)
    const offset = Math.max(Number(options.offset ?? 0), 0)
    const search = typeof options.search === 'string' ? options.search.trim() : ''
    const where = ["r.workspace_id='default'", 'r.profile=?', 'r.deleted_at IS NULL']
    const bind: unknown[] = [this.profile]
    if (search) {
      const p = `%${search}%`
      where.push('(r.receipt_number LIKE ? OR r.description LIKE ? OR r.notes LIKE ? OR r.reference_number LIKE ?)')
      bind.push(p, p, p, p)
    }
    if (options.customerId) { where.push('r.customer_id=?'); bind.push(options.customerId) }
    if (options.propertyId) { where.push('r.property_id=?'); bind.push(options.propertyId) }
    if (options.receiptType) { where.push('r.receipt_type=?'); bind.push(options.receiptType) }
    if (options.status) { where.push('r.status=?'); bind.push(options.status) }
    if (options.fromDate) { where.push('r.receipt_date>=?'); bind.push(options.fromDate) }
    if (options.toDate) { where.push('r.receipt_date<=?'); bind.push(options.toDate) }
    const whereSql = `WHERE ${where.join(' AND ')}`
    const total = Number(this.db.selectValue(`SELECT COUNT(*) FROM receipts r ${whereSql}`, bind) ?? 0)
    const items = this.db.selectObjects(
      `SELECT r.id, r.receipt_number as receiptNumber, r.receipt_type as receiptType, r.customer_id as customerId, c.full_name as customerName,
              r.property_id as propertyId, p.name as propertyName, p.property_type as propertyType, r.receipt_date as receiptDate,
              r.payment_period as paymentPeriod, r.amount_paise as amountPaise, r.payment_method as paymentMethod, r.status,
              r.reference_number as referenceNumber, r.description, r.notes, r.created_at as createdAt, r.updated_at as updatedAt
       FROM receipts r
       LEFT JOIN customers c ON c.id=r.customer_id
       LEFT JOIN properties p ON p.id=r.property_id
       ${whereSql}
       ORDER BY r.receipt_date DESC, r.created_at DESC
       LIMIT ? OFFSET ?`,
      [...bind, limit, offset],
    )
    return { items, total, limit, offset }
  }

  getReceipt(id: string) {
    const row = this.db.selectObject(
      `SELECT r.id, r.receipt_number as receiptNumber, r.receipt_type as receiptType, r.customer_id as customerId, c.full_name as customerName,
              r.property_id as propertyId, p.name as propertyName, p.property_type as propertyType, r.receipt_date as receiptDate,
              r.payment_period as paymentPeriod, r.amount_paise as amountPaise, r.payment_method as paymentMethod, r.status,
              r.reference_number as referenceNumber, r.description, r.notes, r.created_at as createdAt, r.updated_at as updatedAt
       FROM receipts r
       LEFT JOIN customers c ON c.id=r.customer_id
       LEFT JOIN properties p ON p.id=r.property_id
       WHERE r.workspace_id='default' AND r.profile=? AND r.id=? AND r.deleted_at IS NULL`,
      [this.profile, id],
    ) as any
    if (!row) throw new Error('Receipt not found.')
    const details = this.db.selectObjects(`SELECT field_key as fieldKey, field_value as fieldValue FROM receipt_details WHERE receipt_id=? ORDER BY id ASC`, [id])
    const items = this.db.selectObjects(`SELECT description, quantity, rate_paise as ratePaise, discount_paise as discountPaise, line_total_paise as lineTotalPaise FROM receipt_items WHERE receipt_id=? ORDER BY sort_order ASC, id ASC`, [id])
    return { ...row, details, items }
  }

  private nextReceiptNumber(receiptDate: string, now: string): string {
    const year = Number(String(receiptDate).slice(0, 4)) || new Date().getFullYear()
    const prefix = String(this.db.selectValue(`SELECT value FROM settings WHERE workspace_id='default' AND profile=? AND key='receipt.prefix'`, [this.profile]) ?? 'PN')
    const row = this.db.selectObject(`SELECT next_number as nextNumber FROM receipt_sequences WHERE workspace_id='default' AND profile=? AND year=?`, [this.profile, year]) as any
    const next = Math.max(1, Number(row?.nextNumber ?? 1))
    this.db.exec(
      `INSERT INTO receipt_sequences (workspace_id, profile, year, prefix, next_number, updated_at)
       VALUES ('default', ?, ?, ?, ?, ?)
       ON CONFLICT(workspace_id, profile, year)
       DO UPDATE SET next_number=excluded.next_number, prefix=excluded.prefix, updated_at=excluded.updated_at`,
      { bind: [this.profile, year, prefix, next + 1, now] },
    )
    return `${prefix}-${year}-${String(next).padStart(4, '0')}`
  }

  private replaceReceiptChildren(receiptId: string, input: any) {
    this.db.exec(`DELETE FROM receipt_details WHERE receipt_id=?`, [receiptId])
    this.db.exec(`DELETE FROM receipt_items WHERE receipt_id=?`, [receiptId])
    for (const detail of (Array.isArray(input.details) ? input.details : [])) {
      const key = String(detail?.fieldKey ?? '').trim()
      if (!key) continue
      this.db.exec(`INSERT INTO receipt_details (receipt_id, field_key, field_value) VALUES (?, ?, ?)`, [receiptId, key, String(detail?.fieldValue ?? '')])
    }
    ;(Array.isArray(input.items) ? input.items : []).forEach((item: any, index: number) => {
      const desc = String(item?.description ?? '').trim()
      if (!desc) return
      const qty = Number(item?.quantity ?? 1)
      const rate = Math.max(0, Math.trunc(Number(item?.ratePaise ?? 0)))
      const discount = Math.max(0, Math.trunc(Number(item?.discountPaise ?? 0)))
      const lineTotal = Math.max(0, Math.round(qty * rate - discount))
      this.db.exec(
        `INSERT INTO receipt_items (receipt_id, sort_order, description, quantity, rate_paise, discount_paise, line_total_paise)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [receiptId, index, desc, qty, rate, discount, lineTotal],
      )
    })
  }

  createReceipt(input: any) {
    const now = nowIso()
    const id = randomUUID()
    const receiptDate = String(input.receiptDate ?? '').trim()
    if (!/^\d{4}-\d{2}-\d{2}$/.test(receiptDate)) throw new Error('Receipt date is required.')
    const receiptType = String(input.receiptType ?? '').trim()
    if (!receiptType) throw new Error('Receipt type is required.')
    const paymentMethod = String(input.paymentMethod ?? '').trim()
    if (!paymentMethod) throw new Error('Payment method is required.')
    const amountPaise = Math.trunc(Number(input.amountPaise))
    if (!Number.isFinite(amountPaise) || amountPaise <= 0) throw new Error('Amount must be greater than zero.')
    const receiptNumber = this.nextReceiptNumber(receiptDate, now)
    this.db.exec(
      `INSERT INTO receipts (id, workspace_id, profile, receipt_number, receipt_type, customer_id, property_id, receipt_date, payment_period, amount_paise, payment_method, reference_number, description, notes, status, created_at, updated_at)
       VALUES (?, 'default', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      { bind: [id, this.profile, receiptNumber, receiptType, input.customerId ?? null, input.propertyId ?? null, receiptDate, input.paymentPeriod ?? null, amountPaise, paymentMethod, input.referenceNumber ?? null, input.description ?? null, input.notes ?? null, String(input.status ?? 'issued'), now, now] },
    )
    this.replaceReceiptChildren(id, input)
    return this.getReceipt(id)
  }

  updateReceipt(id: string, input: any) {
    const existing = this.getReceipt(id) as any
    const now = nowIso()
    const receiptDate = String(input.receiptDate ?? existing.receiptDate ?? '').trim()
    if (!/^\d{4}-\d{2}-\d{2}$/.test(receiptDate)) throw new Error('Receipt date is required.')
    const receiptType = String(input.receiptType ?? existing.receiptType ?? '').trim()
    if (!receiptType) throw new Error('Receipt type is required.')
    const paymentMethod = String(input.paymentMethod ?? existing.paymentMethod ?? '').trim()
    if (!paymentMethod) throw new Error('Payment method is required.')
    const amountPaise = Math.trunc(Number(input.amountPaise))
    if (!Number.isFinite(amountPaise) || amountPaise <= 0) throw new Error('Amount must be greater than zero.')
    this.db.exec(
      `UPDATE receipts SET receipt_type=?, customer_id=?, property_id=?, receipt_date=?, payment_period=?, amount_paise=?, payment_method=?, reference_number=?, description=?, notes=?, status=?, updated_at=?
       WHERE workspace_id='default' AND profile=? AND id=?`,
      { bind: [receiptType, input.customerId ?? null, input.propertyId ?? null, receiptDate, input.paymentPeriod ?? null, amountPaise, paymentMethod, input.referenceNumber ?? null, input.description ?? null, input.notes ?? null, String(input.status ?? existing.status ?? 'issued'), now, this.profile, id] },
    )
    this.replaceReceiptChildren(id, input)
    return this.getReceipt(id)
  }

  deleteReceipt(id: string) {
    this.getReceipt(id)
    this.db.exec(`DELETE FROM receipts WHERE workspace_id='default' AND profile=? AND id=?`, { bind: [this.profile, id] })
    return null
  }

  getReportSummary(_options: any = {}) {
    const totals = this.db.selectObject(
      `SELECT COUNT(*) as receiptCount,
              COALESCE(SUM(CASE WHEN status!='cancelled' THEN amount_paise ELSE 0 END),0) as totalPaise,
              COALESCE(SUM(CASE WHEN status='cancelled' THEN 1 ELSE 0 END),0) as cancelledCount
       FROM receipts WHERE workspace_id='default' AND profile=? AND deleted_at IS NULL`,
      [this.profile],
    ) as any
    const cancelled = Number(totals?.cancelledCount ?? 0)
    const count = Math.max(0, Number(totals?.receiptCount ?? 0) - cancelled)
    const totalPaise = Number(totals?.totalPaise ?? 0)
    return {
      receiptCount: count,
      cancelledCount: cancelled,
      totalPaise,
      averagePaise: count > 0 ? Math.round(totalPaise / count) : 0,
      byDay: [],
      byMonth: [],
      byYear: [],
      byCategory: [],
      byPaymentMethod: [],
      byCustomer: [],
      byProperty: [],
    }
  }

  deleteAllData() {
    return this.db.transaction('IMMEDIATE', () => {
      this.db.exec(`DELETE FROM receipt_items WHERE receipt_id IN (SELECT id FROM receipts WHERE workspace_id='default')`)
      this.db.exec(`DELETE FROM receipt_details WHERE receipt_id IN (SELECT id FROM receipts WHERE workspace_id='default')`)
      this.db.exec(`DELETE FROM receipts WHERE workspace_id='default'`)
      this.db.exec(`DELETE FROM receipt_sequences WHERE workspace_id='default'`)
      this.db.exec(`DELETE FROM change_log WHERE workspace_id='default'`)
      this.db.exec(`DELETE FROM customers WHERE workspace_id='default'`)
      this.db.exec(`DELETE FROM properties WHERE workspace_id='default'`)
      this.db.exec(`DELETE FROM settings WHERE workspace_id='default'`)
      this.ensureSettings('business')
      this.ensureSettings('individual')
      return null
    })
  }

  backupDatabaseSnapshot(dir: string): { path: string } {
    fs.mkdirSync(dir, { recursive: true })
    const stamp = nowIso().replace(/[:.]/g, '-')
    const out = path.resolve(dir, `paynote-${stamp}.sqlite`)
    const escaped = out.replace(/'/g, "''")
    this.db.exec(`VACUUM INTO '${escaped}'`)
    return { path: out }
  }

  exportBackup() {
    const customers = this.db.selectObjects(`SELECT id, full_name as fullName, phone, email, address, notes, created_at as createdAt, updated_at as updatedAt FROM customers WHERE workspace_id='default' AND profile=? AND deleted_at IS NULL`, [this.profile])
    const properties = this.db.selectObjects(`SELECT id, name, property_type as propertyType, property_number as propertyNumber, address, description, notes, created_at as createdAt, updated_at as updatedAt FROM properties WHERE workspace_id='default' AND profile=? AND deleted_at IS NULL`, [this.profile])
    const receiptIds = this.db.selectObjects(`SELECT id FROM receipts WHERE workspace_id='default' AND profile=? AND deleted_at IS NULL ORDER BY receipt_date DESC, created_at DESC`, [this.profile]) as any[]
    const receipts = receiptIds.map((r) => this.getReceipt(String(r.id)))
    const settings = this.listSettings()
    const sequences = this.db.selectObjects(`SELECT year, prefix, next_number as nextNumber, updated_at as updatedAt FROM receipt_sequences WHERE workspace_id='default' AND profile=? ORDER BY year ASC`, [this.profile])
    const data = { customers, properties, receipts, receiptCsv: '', settings, sequences }
    return {
      manifest: {
        app: 'paynote',
        formatVersion: 1,
        schemaVersion: 3,
        createdAt: nowIso(),
        checksum: backupChecksum(data),
        counts: { customers: customers.length, properties: properties.length, receipts: receipts.length, settings: settings.length },
      },
      ...data,
    }
  }

  restoreBackup(backup: any, mode: 'merge' | 'replace') {
    if (!backup || typeof backup !== 'object') throw new Error('Backup file is invalid.')
    if (backup.manifest?.app !== 'paynote') throw new Error('This file is not a PayNote backup.')
    if (backup.manifest?.formatVersion !== 1) throw new Error('Unsupported backup format.')
    const data = {
      customers: Array.isArray(backup.customers) ? backup.customers : [],
      properties: Array.isArray(backup.properties) ? backup.properties : [],
      receipts: Array.isArray(backup.receipts) ? backup.receipts : [],
      receiptCsv: typeof backup.receiptCsv === 'string' ? backup.receiptCsv : '',
      settings: Array.isArray(backup.settings) ? backup.settings : [],
      sequences: Array.isArray(backup.sequences) ? backup.sequences : [],
    }
    if (backup.manifest?.checksum && String(backup.manifest.checksum) !== backupChecksum(data)) throw new Error('Backup checksum mismatch.')
    const now = nowIso()
    return this.db.transaction('IMMEDIATE', () => {
      const counts = { customers: 0, properties: 0, receipts: 0, settings: 0 }
      if (mode === 'replace') {
        this.db.exec(`DELETE FROM receipt_items WHERE receipt_id IN (SELECT id FROM receipts WHERE workspace_id='default' AND profile=?)`, [this.profile])
        this.db.exec(`DELETE FROM receipt_details WHERE receipt_id IN (SELECT id FROM receipts WHERE workspace_id='default' AND profile=?)`, [this.profile])
        this.db.exec(`DELETE FROM receipts WHERE workspace_id='default' AND profile=?`, [this.profile])
        this.db.exec(`DELETE FROM receipt_sequences WHERE workspace_id='default' AND profile=?`, [this.profile])
        this.db.exec(`DELETE FROM customers WHERE workspace_id='default' AND profile=?`, [this.profile])
        this.db.exec(`DELETE FROM properties WHERE workspace_id='default' AND profile=?`, [this.profile])
        this.db.exec(`DELETE FROM settings WHERE workspace_id='default' AND profile=?`, [this.profile])
        this.ensureSettings(this.profile)
      }
      for (const c of data.customers) { const id=String((c as any).id ?? randomUUID()); const fullName=String((c as any).fullName ?? '').trim(); if(!fullName) continue; this.db.exec(`INSERT OR ${mode==='replace'?'REPLACE':'IGNORE'} INTO customers (id, workspace_id, profile, full_name, phone, email, address, notes, created_at, updated_at) VALUES (?, 'default', ?, ?, ?, ?, ?, ?, ?, ?)`, {bind:[id,this.profile,fullName,(c as any).phone??null,(c as any).email??null,(c as any).address??null,(c as any).notes??null,String((c as any).createdAt??now),String((c as any).updatedAt??now)]}); counts.customers++; }
      for (const p of data.properties) { const id=String((p as any).id ?? randomUUID()); const name=String((p as any).name ?? '').trim(); const propertyType=String((p as any).propertyType ?? '').trim(); if(!name||!propertyType) continue; this.db.exec(`INSERT OR ${mode==='replace'?'REPLACE':'IGNORE'} INTO properties (id, workspace_id, profile, name, property_type, property_number, address, description, notes, created_at, updated_at) VALUES (?, 'default', ?, ?, ?, ?, ?, ?, ?, ?, ?)`, {bind:[id,this.profile,name,propertyType,(p as any).propertyNumber??null,(p as any).address??null,(p as any).description??null,(p as any).notes??null,String((p as any).createdAt??now),String((p as any).updatedAt??now)]}); counts.properties++; }
      for (const r of data.receipts) { const id=String((r as any).id ?? randomUUID()); const receiptNumber=String((r as any).receiptNumber ?? '').trim(); if(!receiptNumber) continue; const receiptDate=String((r as any).receiptDate ?? now.slice(0,10)); const amountPaise=Math.max(0,Math.trunc(Number((r as any).amountPaise ?? 0))); this.db.exec(`INSERT OR ${mode==='replace'?'REPLACE':'IGNORE'} INTO receipts (id, workspace_id, profile, receipt_number, receipt_type, customer_id, property_id, receipt_date, payment_period, amount_paise, payment_method, reference_number, description, notes, status, created_at, updated_at) VALUES (?, 'default', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, {bind:[id,this.profile,receiptNumber,String((r as any).receiptType ?? ''),(r as any).customerId??null,(r as any).propertyId??null,receiptDate,(r as any).paymentPeriod??null,amountPaise,String((r as any).paymentMethod ?? ''),(r as any).referenceNumber??null,(r as any).description??null,(r as any).notes??null,String((r as any).status ?? 'issued'),String((r as any).createdAt??now),String((r as any).updatedAt??now)]}); this.replaceReceiptChildren(id,r); counts.receipts++; }
      for (const s of data.settings) { const key=String((s as any).key ?? '').trim(); if(!key) continue; this.db.exec(`INSERT INTO settings (workspace_id, profile, key, value, updated_at) VALUES ('default', ?, ?, ?, ?) ON CONFLICT(workspace_id, profile, key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at`, {bind:[this.profile,key,String((s as any).value ?? ''),String((s as any).updatedAt??now)]}); counts.settings++; }
      for (const seq of data.sequences) { const year=Number((seq as any).year); if(!Number.isFinite(year)) continue; this.db.exec(`INSERT INTO receipt_sequences (workspace_id, profile, year, prefix, next_number, updated_at) VALUES ('default', ?, ?, ?, ?, ?) ON CONFLICT(workspace_id, profile, year) DO UPDATE SET next_number=MAX(next_number, excluded.next_number), prefix=excluded.prefix, updated_at=excluded.updated_at`, {bind:[this.profile,Math.trunc(year),String((seq as any).prefix ?? 'PN'),Math.max(1,Math.trunc(Number((seq as any).nextNumber ?? 1))),String((seq as any).updatedAt??now)]}); }
      return { mode, ...counts }
    })
  }
  getReportSummary(_options: any = {}) {
    const totals = this.db.selectObject(
      `SELECT COUNT(*) as receiptCount,
              COALESCE(SUM(CASE WHEN status!='cancelled' THEN amount_paise ELSE 0 END),0) as totalPaise,
              COALESCE(SUM(CASE WHEN status='cancelled' THEN 1 ELSE 0 END),0) as cancelledCount
       FROM receipts WHERE workspace_id='default' AND profile=? AND deleted_at IS NULL`,
      [this.profile],
    ) as any
    const cancelled = Number(totals?.cancelledCount ?? 0)
    const count = Math.max(0, Number(totals?.receiptCount ?? 0) - cancelled)
    const totalPaise = Number(totals?.totalPaise ?? 0)
    return {
      receiptCount: count,
      cancelledCount: cancelled,
      totalPaise,
      averagePaise: count > 0 ? Math.round(totalPaise / count) : 0,
      byDay: [],
      byMonth: [],
      byYear: [],
      byCategory: [],
      byPaymentMethod: [],
      byCustomer: [],
      byProperty: [],
    }
  }

  deleteAllData() {
    return this.db.transaction('IMMEDIATE', () => {
      this.db.exec(`DELETE FROM receipt_items WHERE receipt_id IN (SELECT id FROM receipts WHERE workspace_id='default')`)
      this.db.exec(`DELETE FROM receipt_details WHERE receipt_id IN (SELECT id FROM receipts WHERE workspace_id='default')`)
      this.db.exec(`DELETE FROM receipts WHERE workspace_id='default'`)
      this.db.exec(`DELETE FROM receipt_sequences WHERE workspace_id='default'`)
      this.db.exec(`DELETE FROM change_log WHERE workspace_id='default'`)
      this.db.exec(`DELETE FROM customers WHERE workspace_id='default'`)
      this.db.exec(`DELETE FROM properties WHERE workspace_id='default'`)
      this.db.exec(`DELETE FROM settings WHERE workspace_id='default'`)
      this.ensureSettings('business')
      this.ensureSettings('individual')
      return null
    })
  }

  backupDatabaseSnapshot(dir: string): { path: string } {
    fs.mkdirSync(dir, { recursive: true })
    const stamp = nowIso().replace(/[:.]/g, '-')
    const out = path.resolve(dir, `paynote-${stamp}.sqlite`)
    const escaped = out.replace(/'/g, "''")
    this.db.exec(`VACUUM INTO '${escaped}'`)
    return { path: out }
  }

  exportBackup() {
    const customers = this.db.selectObjects(`SELECT id, full_name as fullName, phone, email, address, notes, created_at as createdAt, updated_at as updatedAt FROM customers WHERE workspace_id='default' AND profile=? AND deleted_at IS NULL`, [this.profile])
    const properties = this.db.selectObjects(`SELECT id, name, property_type as propertyType, property_number as propertyNumber, address, description, notes, created_at as createdAt, updated_at as updatedAt FROM properties WHERE workspace_id='default' AND profile=? AND deleted_at IS NULL`, [this.profile])
    const receiptIds = this.db.selectObjects(`SELECT id FROM receipts WHERE workspace_id='default' AND profile=? AND deleted_at IS NULL ORDER BY receipt_date DESC, created_at DESC`, [this.profile]) as any[]
    const receipts = receiptIds.map((r) => this.getReceipt(String(r.id)))
    const settings = this.listSettings()
    const sequences = this.db.selectObjects(`SELECT year, prefix, next_number as nextNumber, updated_at as updatedAt FROM receipt_sequences WHERE workspace_id='default' AND profile=? ORDER BY year ASC`, [this.profile])
    const data = { customers, properties, receipts, receiptCsv: '', settings, sequences }
    return {
      manifest: {
        app: 'paynote',
        formatVersion: 1,
        schemaVersion: 3,
        createdAt: nowIso(),
        checksum: backupChecksum(data),
        counts: { customers: customers.length, properties: properties.length, receipts: receipts.length, settings: settings.length },
      },
      ...data,
    }
  }

  restoreBackup(backup: any, mode: 'merge' | 'replace') {
    if (!backup || typeof backup !== 'object') throw new Error('Backup file is invalid.')
    if (backup.manifest?.app !== 'paynote') throw new Error('This file is not a PayNote backup.')
    if (backup.manifest?.formatVersion !== 1) throw new Error('Unsupported backup format.')
    if (backup.manifest?.checksum) {
      const data = {
        customers: Array.isArray(backup.customers) ? backup.customers : [],
        properties: Array.isArray(backup.properties) ? backup.properties : [],
        receipts: Array.isArray(backup.receipts) ? backup.receipts : [],
        receiptCsv: typeof backup.receiptCsv === 'string' ? backup.receiptCsv : '',
        settings: Array.isArray(backup.settings) ? backup.settings : [],
        sequences: Array.isArray(backup.sequences) ? backup.sequences : [],
      }
      if (String(backup.manifest.checksum) !== backupChecksum(data)) {
        throw new Error('This backup file appears damaged or altered (checksum mismatch).')
      }
    }
    const customers = Array.isArray(backup.customers) ? backup.customers : []
    const properties = Array.isArray(backup.properties) ? backup.properties : []
    const receipts = Array.isArray(backup.receipts) ? backup.receipts : []
    const settings = Array.isArray(backup.settings) ? backup.settings : []
    const sequences = Array.isArray(backup.sequences) ? backup.sequences : []
    const now = nowIso()
    return this.db.transaction('IMMEDIATE', () => {
      if (mode === 'replace') {
        this.db.exec(`DELETE FROM receipt_items WHERE receipt_id IN (SELECT id FROM receipts WHERE workspace_id='default' AND profile=?)`, [this.profile])
        this.db.exec(`DELETE FROM receipt_details WHERE receipt_id IN (SELECT id FROM receipts WHERE workspace_id='default' AND profile=?)`, [this.profile])
        this.db.exec(`DELETE FROM receipts WHERE workspace_id='default' AND profile=?`, [this.profile])
        this.db.exec(`DELETE FROM receipt_sequences WHERE workspace_id='default' AND profile=?`, [this.profile])
        this.db.exec(`DELETE FROM customers WHERE workspace_id='default' AND profile=?`, [this.profile])
        this.db.exec(`DELETE FROM properties WHERE workspace_id='default' AND profile=?`, [this.profile])
        this.db.exec(`DELETE FROM settings WHERE workspace_id='default' AND profile=?`, [this.profile])
        this.ensureSettings(this.profile)
      }
      for (const c of customers) {
        if (!c?.id || !c?.fullName) continue
        const exists = this.db.selectValue(`SELECT 1 FROM customers WHERE id=? AND workspace_id='default'`, [String(c.id)])
        if (exists && mode !== 'merge') continue
        this.db.exec(`INSERT INTO customers (id,workspace_id,profile,full_name,phone,email,address,notes,created_at,updated_at)
          VALUES (?,'default',?,?,?,?,?,?,?,?)
          ON CONFLICT(id) DO ${mode === 'merge' ? 'UPDATE SET full_name=excluded.full_name,phone=excluded.phone,email=excluded.email,address=excluded.address,notes=excluded.notes,updated_at=excluded.updated_at' : 'NOTHING'}`,
          { bind: [String(c.id), this.profile, String(c.fullName), String(c.phone ?? ''), c.email ?? null, c.address ?? null, c.notes ?? null, String(c.createdAt ?? now), String(c.updatedAt ?? now)] })
      }
      for (const p of properties) {
        if (!p?.id || !p?.name) continue
        this.db.exec(`INSERT INTO properties (id,workspace_id,profile,name,property_type,property_number,address,description,notes,created_at,updated_at)
          VALUES (?,'default',?,?,?,?,?,?,?,?,?)
          ON CONFLICT(id) DO ${mode === 'merge' ? 'UPDATE SET name=excluded.name,property_type=excluded.property_type,property_number=excluded.property_number,address=excluded.address,description=excluded.description,notes=excluded.notes,updated_at=excluded.updated_at' : 'NOTHING'}`,
          { bind: [String(p.id), this.profile, String(p.name), String(p.propertyType ?? 'other'), p.propertyNumber ?? null, p.address ?? null, p.description ?? null, p.notes ?? null, String(p.createdAt ?? now), String(p.updatedAt ?? now)] })
      }
      for (const r of receipts) {
        if (!r?.id || !r?.receiptNumber) continue
        this.db.exec(`INSERT INTO receipts (id,workspace_id,profile,receipt_number,receipt_type,customer_id,property_id,receipt_date,payment_period,amount_paise,payment_method,reference_number,description,notes,status,created_at,updated_at)
          VALUES (?,'default',?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
          ON CONFLICT(id) DO ${mode === 'merge' ? 'UPDATE SET receipt_type=excluded.receipt_type,customer_id=excluded.customer_id,property_id=excluded.property_id,receipt_date=excluded.receipt_date,payment_period=excluded.payment_period,amount_paise=excluded.amount_paise,payment_method=excluded.payment_method,reference_number=excluded.reference_number,description=excluded.description,notes=excluded.notes,status=excluded.status,updated_at=excluded.updated_at' : 'NOTHING'}`,
          { bind: [String(r.id), this.profile, String(r.receiptNumber), String(r.receiptType ?? ''), r.customerId ?? null, r.propertyId ?? null, String(r.receiptDate ?? now.slice(0,10)), r.paymentPeriod ?? null, Math.max(0, Math.trunc(Number(r.amountPaise ?? 0))), String(r.paymentMethod ?? ''), r.referenceNumber ?? null, r.description ?? null, r.notes ?? null, String(r.status ?? 'issued'), String(r.createdAt ?? now), String(r.updatedAt ?? now)] })
        this.replaceReceiptChildren(String(r.id), r)
      }
      for (const s of settings) {
        if (!s?.key) continue
        this.db.exec(`INSERT INTO settings (workspace_id,profile,key,value,updated_at) VALUES ('default',?,?,?,?)
          ON CONFLICT(workspace_id,profile,key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at`,
          { bind: [this.profile, String(s.key), String(s.value ?? ''), String(s.updatedAt ?? now)] })
      }
      this.ensureSettings(this.profile)
      for (const seq of sequences) {
        if (seq?.year === undefined || seq?.year === null) continue
        this.db.exec(`INSERT INTO receipt_sequences (workspace_id,profile,year,prefix,next_number,updated_at)
          VALUES ('default',?,?,?,?,?)
          ON CONFLICT(workspace_id,profile,year) DO UPDATE SET prefix=excluded.prefix,next_number=MAX(receipt_sequences.next_number,excluded.next_number),updated_at=excluded.updated_at`,
          { bind: [this.profile, Number(seq.year), String(seq.prefix ?? 'PN'), Math.max(1, Number(seq.nextNumber ?? 1)), String(seq.updatedAt ?? now)] })
      }
      return { customers: customers.length, properties: properties.length, receipts: receipts.length, settings: settings.length, mode }
    })
  }
}
