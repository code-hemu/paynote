import fs from 'node:fs'
import path from 'node:path'
import type { ServerStore } from './store.ts'

export interface BackupSchedulerOptions {
  dir: string
  intervalMs: number
  retain: number
}

export function startBackupScheduler(store: ServerStore, options: BackupSchedulerOptions): NodeJS.Timeout {
  fs.mkdirSync(options.dir, { recursive: true })

  const run = () => {
    const backup = store.exportBackup()
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const file = path.join(options.dir, `paynote-backup-${stamp}.json`)
    fs.writeFileSync(file, JSON.stringify(backup, null, 2), 'utf8')
    prune(options.dir, options.retain)
    console.log(`[backup] wrote ${file}`)
  }

  run()
  return setInterval(run, options.intervalMs)
}

function prune(dir: string, retain: number): void {
  const files = fs.readdirSync(dir)
    .filter((name) => name.startsWith('paynote-backup-') && name.endsWith('.json'))
    .sort()
  const extra = files.length - retain
  for (let i = 0; i < extra; i += 1) {
    fs.rmSync(path.join(dir, files[i]!), { force: true })
  }
}
