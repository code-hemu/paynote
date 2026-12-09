import { createApp } from './app/app.ts'
import { createBackupPage } from './app/backup.ts'
import { createCustomerPage } from './app/customer-page.ts'
import { createDashboard } from './app/dashboard.ts'
import { createPinGate } from './app/pin-gate.ts'
import { createPropertyPage } from './app/property-page.ts'
import { createReceiptPage } from './app/receipt-page.ts'
import { createReports } from './app/reports.ts'
import { applyTheme, createSettingsPage, readTheme } from './app/settings.ts'
import { installGlobalErrorHandling } from './app/error-handling.ts'
import {
  clearSharedReceiptUrl,
  markSharedReceiptNoIndex,
  openSharedReceipt,
} from './app/shared-receipt.ts'
import {
  closeDatabase,
  getDatabaseClient,
  setDatabaseKey,
} from './services/database.ts'
import { getAppMode } from './services/app-mode.ts'
import { refreshAppPreferences } from './services/preferences.ts'
import { readReceiptShareToken } from './services/receipt-share.ts'

applyTheme(document, readTheme(document))
installGlobalErrorHandling(document)
registerServiceWorker()

let bootstrapped = false
const shareToken = readReceiptShareToken(location.href)

if (shareToken) {
  markSharedReceiptNoIndex(document)
  void openSharedReceipt(document, shareToken).then((loaded) => {
    if (loaded) {
      clearSharedReceiptUrl(window)
    }
  })
} else if (getAppMode() === 'selfhosted') {
  void bootstrapSelfHosted(document)
} else {
  createPinGate(document, {
    onUnlocked: async (key) => {
      setDatabaseKey(key)
      await getDatabaseClient().init()
      bootstrapWorkspace()
    },
    onLocked: async () => {
      await closeDatabase()
    },
  })
}

async function bootstrapSelfHosted(root: Document): Promise<void> {
  try {
    await getDatabaseClient().init()
    bootstrapWorkspace()
    return
  } catch {
    // fall through to server auth screen
  }

  renderServerAuth(root, async () => {
    await getDatabaseClient().init()
    bootstrapWorkspace()
  })
}

function renderServerAuth(root: Document, onReady: () => Promise<void>): void {
  const host = root.body
  host.innerHTML = ''
  const main = root.createElement('main')
  main.style.padding = '24px'
  main.style.maxWidth = '420px'
  main.style.margin = '40px auto'
  main.style.fontFamily = 'system-ui, sans-serif'
  main.innerHTML = `
    <h1 style="margin:0 0 8px">PayNote Server</h1>
    <p style="margin:0 0 16px;color:#444">Sign in to your self-hosted workspace.</p>
    <label style="display:block;margin:0 0 10px">Email<br><input id="pn-email" type="email" autocomplete="username" style="width:100%;padding:10px;margin-top:4px"></label>
    <label style="display:block;margin:0 0 14px">Password<br><input id="pn-pass" type="password" autocomplete="current-password" style="width:100%;padding:10px;margin-top:4px"></label>
    <div style="display:flex;gap:8px">
      <button id="pn-login" type="button" style="padding:10px 14px">Sign in</button>
      <button id="pn-register" type="button" style="padding:10px 14px">Create account</button>
    </div>
    <p id="pn-auth-msg" role="status" style="min-height:1.2em;margin:12px 0 0;color:#a00"></p>
  `
  host.appendChild(main)

  const email = main.querySelector<HTMLInputElement>('#pn-email')
  const pass = main.querySelector<HTMLInputElement>('#pn-pass')
  const msg = main.querySelector<HTMLParagraphElement>('#pn-auth-msg')
  const login = main.querySelector<HTMLButtonElement>('#pn-login')
  const register = main.querySelector<HTMLButtonElement>('#pn-register')

  const run = async (path: '/api/auth/login' | '/api/auth/register') => {
    if (!email || !pass || !msg) return
    msg.textContent = 'Working...'
    try {
      const env = (import.meta as unknown as { env?: Record<string, unknown> }).env
      const base = typeof env?.VITE_PAYNOTE_API_BASE === 'string' ? env.VITE_PAYNOTE_API_BASE : ''
      const res = await fetch(`${base}${path}`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: email.value.trim(), password: pass.value }),
      })
      const payload = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string | { message?: string } }
      if (!res.ok || !payload.ok) {
        const err = payload.error
        msg.textContent = typeof err === 'string' ? err : err?.message ?? 'Sign-in failed.'
        return
      }
      host.innerHTML = ''
      await onReady()
    } catch (error) {
      msg.textContent = error instanceof Error ? error.message : 'Sign-in failed.'
    }
  }

  login?.addEventListener('click', () => void run('/api/auth/login'))
  register?.addEventListener('click', () => void run('/api/auth/register'))
}

function bootstrapWorkspace() {
  if (bootstrapped) {
    window.dispatchEvent(new CustomEvent('paynote:data-changed'))
    return
  }

  bootstrapped = true
  void refreshAppPreferences().catch(() => {})

  createApp()
  createDashboard(document)
  createReceiptPage(document)
  createCustomerPage(document)
  createPropertyPage(document)
  createReports(document)
  createBackupPage(document)
  createSettingsPage(document)
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || location.port === '5173') {
    return
  }

  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('./sw.js').catch(() => {
      // Offline support is optional; the app works without it.
    })
  })
}
