import {
  SECURE_DATABASE_KEY,
  SECURE_DATABASE_NAME,
  SECURE_DATABASE_STORE,
} from '../db/constants.ts'

export interface StoredDatabase {
  version: 1
  iv: Uint8Array<ArrayBuffer>
  ciphertext: Uint8Array<ArrayBuffer>
  updatedAt: string
}

const OPFS_DIR = 'paynote-secure'
const OPFS_FILE = 'paynote.sqlite.enc'

function indexedDb(): IDBFactory | null {
  return globalThis.indexedDB ?? null
}

function canUseIndexedDb(): boolean {
  return indexedDb() !== null
}

async function openDatabase(): Promise<IDBDatabase> {
  const factory = indexedDb()

  if (!factory) {
    throw new Error(
      'This browser does not support IndexedDB, which PayNote uses to store the encrypted database.',
    )
  }

  return new Promise((resolve, reject) => {
    const request = factory.open(SECURE_DATABASE_NAME, 1)

    request.onupgradeneeded = () => {
      const database = request.result

      if (!database.objectStoreNames.contains(SECURE_DATABASE_STORE)) {
        database.createObjectStore(SECURE_DATABASE_STORE)
      }
    }

    request.onerror = () => {
      reject(
        request.error ??
          new Error('The encrypted database could not be opened.'),
      )
    }

    request.onsuccess = () => {
      resolve(request.result)
    }
  })
}

function readValue<T>(
  store: IDBObjectStore,
  key: IDBValidKey,
): Promise<T | null> {
  return new Promise((resolve, reject) => {
    const request = store.get(key)

    request.onerror = () => {
      reject(request.error ?? new Error('The encrypted database could not be read.'))
    }

    request.onsuccess = () => {
      resolve((request.result as T | undefined) ?? null)
    }
  })
}

function writeValue(
  store: IDBObjectStore,
  key: IDBValidKey,
  value: StoredDatabase,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = store.put(value, key)

    request.onerror = () => {
      reject(
        request.error ?? new Error('The encrypted database could not be saved.'),
      )
    }

    request.onsuccess = () => {
      resolve()
    }
  })
}

function transactionComplete(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => {
      resolve()
    }
    transaction.onerror = () => {
      reject(
        transaction.error ??
          new Error('The encrypted database transaction failed.'),
      )
    }
    transaction.onabort = () => {
      reject(
        transaction.error ??
          new Error('The encrypted database transaction was aborted.'),
      )
    }
  })
}

async function readFromIndexedDb(): Promise<StoredDatabase | null> {
  if (!canUseIndexedDb()) {
    return null
  }

  const database = await openDatabase()

  try {
    const transaction = database.transaction(SECURE_DATABASE_STORE, 'readonly')
    const value = await readValue<unknown>(
      transaction.objectStore(SECURE_DATABASE_STORE),
      SECURE_DATABASE_KEY,
    )

    if (value === null) {
      return null
    }

    if (!isStoredDatabase(value)) {
      throw new Error(
        'The encrypted database is damaged or was created by an incompatible PayNote version.',
      )
    }

    return value
  } finally {
    database.close()
  }
}

async function hasIndexedDbRecord(): Promise<boolean> {
  if (!canUseIndexedDb()) {
    return false
  }

  const database = await openDatabase()

  try {
    const transaction = database.transaction(SECURE_DATABASE_STORE, 'readonly')
    const store = transaction.objectStore(SECURE_DATABASE_STORE)

    return await new Promise<boolean>((resolve, reject) => {
      const request = store.count(SECURE_DATABASE_KEY)

      request.onerror = () => {
        reject(
          request.error ??
            new Error('The encrypted database could not be read.'),
        )
      }

      request.onsuccess = () => {
        resolve(request.result > 0)
      }
    })
  } finally {
    database.close()
  }
}

async function writeToIndexedDb(
  iv: Uint8Array,
  ciphertext: Uint8Array,
): Promise<void> {
  const database = await openDatabase()

  try {
    const transaction = database.transaction(SECURE_DATABASE_STORE, 'readwrite')
    const complete = transactionComplete(transaction)
    await writeValue(
      transaction.objectStore(SECURE_DATABASE_STORE),
      SECURE_DATABASE_KEY,
      {
        version: 1,
        iv: new Uint8Array(iv),
        ciphertext: new Uint8Array(ciphertext),
        updatedAt: new Date().toISOString(),
      },
    )
    await complete
  } finally {
    database.close()
  }
}

function opfsStorage(): StorageManager | null {
  return globalThis.navigator?.storage ?? null
}

async function getOpfsFile(create: boolean): Promise<FileSystemFileHandle | null> {
  const storage = opfsStorage()

  if (!storage || typeof storage.getDirectory !== 'function') {
    return null
  }

  try {
    const root = await storage.getDirectory()
    const dir = await root.getDirectoryHandle(OPFS_DIR, { create })
    return await dir.getFileHandle(OPFS_FILE, { create })
  } catch {
    return null
  }
}

function encodeBytes(bytes: Uint8Array): string {
  let binary = ''

  for (const byte of bytes) {
    binary += String.fromCharCode(byte)
  }

  return btoa(binary)
}

function decodeBytes(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value)
  const bytes = new Uint8Array(new ArrayBuffer(binary.length))

  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }

  return bytes
}

function isStoredDatabaseJson(
  value: unknown,
): value is { version: 1; iv: string; ciphertext: string; updatedAt: string } {
  if (!value || typeof value !== 'object') {
    return false
  }

  const record = value as Record<string, unknown>
  return (
    record.version === 1 &&
    typeof record.iv === 'string' &&
    typeof record.ciphertext === 'string' &&
    typeof record.updatedAt === 'string'
  )
}

async function readFromOpfs(): Promise<StoredDatabase | null> {
  try {
    const handle = await getOpfsFile(false)

    if (!handle) {
      return null
    }

    const file = await handle.getFile()

    if (file.size === 0) {
      return null
    }

    const value = JSON.parse(await file.text()) as unknown

    if (!isStoredDatabaseJson(value)) {
      throw new Error(
        'The encrypted database is damaged or was created by an incompatible PayNote version.',
      )
    }

    return {
      version: 1,
      iv: decodeBytes(value.iv),
      ciphertext: decodeBytes(value.ciphertext),
      updatedAt: value.updatedAt,
    }
  } catch (error) {
    if (error instanceof Error && error.message.includes('damaged')) {
      throw error
    }

    return null
  }
}

async function hasOpfsRecord(): Promise<boolean> {
  try {
    const handle = await getOpfsFile(false)

    if (!handle) {
      return false
    }

    const file = await handle.getFile()
    return file.size > 0
  } catch {
    return false
  }
}

async function writeToOpfs(
  iv: Uint8Array,
  ciphertext: Uint8Array,
): Promise<void> {
  const handle = await getOpfsFile(true)

  if (!handle) {
    throw new Error('OPFS is not available.')
  }

  const writable = await handle.createWritable()
  const payload = JSON.stringify({
    version: 1,
    iv: encodeBytes(iv),
    ciphertext: encodeBytes(ciphertext),
    updatedAt: new Date().toISOString(),
  })

  await writable.write(payload)
  await writable.close()
}

export async function readStoredDatabase(): Promise<StoredDatabase | null> {
  const opfs = await readFromOpfs()

  if (opfs) {
    return opfs
  }

  return readFromIndexedDb()
}

export async function hasStoredDatabase(): Promise<boolean> {
  return (await hasOpfsRecord()) || (await hasIndexedDbRecord())
}

export async function writeStoredDatabase(
  iv: Uint8Array,
  ciphertext: Uint8Array,
): Promise<void> {
  try {
    const handle = await getOpfsFile(true)

    if (handle) {
      await writeToOpfs(iv, ciphertext)
      return
    }
  } catch {
    // Fall back to IndexedDB when OPFS is unavailable or fails.
  }

  await writeToIndexedDb(iv, ciphertext)
}

function isStoredDatabase(value: unknown): value is StoredDatabase {
  if (!value || typeof value !== 'object') {
    return false
  }

  const record = value as Partial<StoredDatabase>
  return (
    record.version === 1 &&
    record.iv instanceof Uint8Array &&
    record.ciphertext instanceof Uint8Array &&
    typeof record.updatedAt === 'string'
  )
}
