# PayNote — System Settings Diagnostics & Security Posture

Expand the read-only `/admin/system` page from a single static info card into a
live diagnostics view: system information, database stats, and a security
posture panel with pass/warn badges. All values are read-only and secrets are
shown as **set / not set** only — never their values.

## Scope

- Repository: `paynote`
- Server: `server/src/index.ts`, `server/src/api.integration.ts`
- Client: `index.html`, `src/app/admin-page.ts`, `src/styles.css`, `src/app/index-html.test.ts`
- Reuse: existing `requireAdmin`, `secureCookies`, `trustProxy`, `getSignupRateLimit`,
  `app_settings`, `admin_audit_log`, `schema_migrations`

## Status legend

- `[ ]` Not started
- `[~]` In progress
- `[x]` Done and verified

---

## 1. Server endpoint (`server/src/index.ts`)

`GET /api/admin/system` — admin only (`requireAdmin(user)`).

| Group | Field | Source |
|---|---|---|
| `app` | `version` | root `package.json` (fallback `0.1.0`) |
| | `mode` | `dist/paynote-build.json` (fallback `selfhosted`) |
| | `builtAt` | `dist/paynote-build.json` (nullable) |
| `runtime` | `node` | `process.version` |
| | `platform` | `process.platform` |
| | `uptimeSec` | `process.uptime()` |
| | `rssBytes` / `heapUsedBytes` | `process.memoryUsage()` |
| | `serverTime` | `new Date().toISOString()` |
| `database` | `path` | `opened.path` |
| | `schemaVersion` | `MAX(version)` from `schema_migrations` |
| | `journalMode` | `PRAGMA journal_mode` |
| | `fileBytes` | stat `path` + `-wal` + `-shm` |
| | `counts` | `COUNT(*)` for users/customers/properties/receipts/sessions/audit |
| `security` | `sessionCookie` | `{ httpOnly: true, sameSite, secure }` from request scope |
| | `trustProxy` | `trustProxy()` |
| | `corsConfigured` | `PAYNOTE_CORS_ORIGIN` set and not `*` |
| | `backupKeySet` | `Boolean(PAYNOTE_BACKUP_KEY)` |
| | `backupDirSet` | `Boolean(PAYNOTE_BACKUP_DIR)` |
| | `adminEmailCount` | count of `PAYNOTE_ADMIN_EMAILS` |
| | `passwordHashing` | `scrypt` |
| | `sessionTtlDays` | `30` |
| | `rateLimits` | `{ login, register }` (login `20 / 10 min`, register from settings) |

- [x] Add `readFileSync`/`statSync` imports + cached `readJsonFile()` helper
- [x] Add route after `/api/admin/audit`, before the disabled/unknown catch-alls
- [x] Guard with `requireAdmin(user)` (403 for non-admins)
- [x] Never return secret values — booleans/counts only

## 2. System Settings UI (`index.html`)

Replace the `data-route="/admin/system"` section with a structured layout:
page header with health badge + Refresh, a 5-tile stat overview, and three
icon-headed cards in an `.admin-system-grid`.

- [x] Header: title, description, `data-admin-system-health` badge, `data-admin-system-refresh`
- [x] Stat tiles (`.admin-system-stats`): uptime, memory, DB size, users, receipts
- [x] System Information card (icon `#icon-monitor`) — app version, mode, built, node, platform, server time
- [x] Database card (icon `#icon-database`) — path (mono), schema, journal, customers, properties, sessions, audit
- [x] Security posture card (icon `#icon-shield`) grouped into Session & transport, Backups, Access & auth
- [x] Keep every prior `data-admin-*` mount point (relocated, not removed)
- [x] Error line `data-admin-system-error`

## 3. Admin logic (`src/app/admin-page.ts`)

- [x] Selectors for every new mount point + `systemHealth` + `systemRefresh`
- [x] `formatBytes()` and `formatUptime()` helpers
- [x] `setBadge(el, text, tone)` helper using `badge badge-success|danger|neutral`
- [x] `loadSystem()` fetches `/api/admin/system`, fills tiles + info rows
- [x] Compact memory stat (RSS value, heap in tooltip title)
- [x] Backups health badge: nominal vs warning when dir set but key missing; "Unavailable" on error
- [x] Refresh button disables + relabels while loading
- [x] Security badges: secure-cookie warn on HTTP; backup-key warn when dir set but key missing; proxy/cors neutral when off
- [x] Inline error handling on failure (no throw)
- [x] Load on `/admin/system` in `syncRoute()`

## 4. Styles (`src/styles.css`)

- [x] `.admin-system-actions`, `.admin-system-stats` spacing
- [x] `.admin-system-grid` responsive grid (auto-fit `20rem`, stacks <= 700px)
- [x] `.admin-system-group-title` section labels for grouped security checks
- [x] `.admin-system-checks` / `.admin-system-check` tile grid with label + value/badge
- [x] Reuse `.info-list`, `.stat`, `.badge`; no new badge variants

## 5. Tests

- [x] `src/app/index-html.test.ts`: assert all new `data-admin-system-*` / `data-admin-sec-*` markers, stat grid, health + refresh
- [x] `server/src/api.integration.ts`: admin gets 200 with `app`/`runtime`/`database`/`security`; non-admin gets 403; secrets are booleans/counts only

## 6. Verification

- [x] `npm run typecheck`
- [x] `npm run lint`
- [x] `npm test -- --reporter=dot`
- [x] `npm --prefix server run typecheck`
- [x] `npm run server:test`
- [x] `npm run build`

## Acceptance criteria

- [x] Non-admin cannot read `/api/admin/system`
- [x] No secret values (backup key, admin emails, cookies) leave the server
- [x] Page renders all three cards with live values
- [x] Secure/backup/proxy states produce correct pass/warn badges
- [x] Load failure shows an inline error and leaves page usable
- [x] Existing `/admin/system` public-signup row still populated
- [x] Health badge reads "All systems nominal" or warns when backup key is missing
- [x] Refresh re-fetches diagnostics without a full page reload
- [x] Layout is responsive (stat tiles wrap, cards stack on narrow screens)

## Follow-ups (not in this change)

- Maintenance actions (snapshot, integrity check, WAL checkpoint, clear sessions)
- Writable runtime settings (maintenance mode, session TTL, password policy)
- Backup file listing with sizes/ages

## Verification results

- `npm run typecheck` — pass
- `npm run lint` — pass
- `npm test -- --reporter=dot` — 230 passed, 0 failed
- `npm --prefix server run typecheck` — pass
- `npm run server:test` — pass (`api integration ok`)
- `npm run build` — pass (`main-MEQPT3TP.js`, `styles-HOQMFINI.css`)
- Side fix: eqeqeq lint warning on `schemaVersion` null check → `Number.isFinite()`
- Visual pass: stat overview + icon card headers + grouped security checks + health/refresh


---

# PayNote — Registration Settings Restyle & Restructure

Bring `/admin/signup` up to the visual and structural standard of the redesigned
System Settings page: at-a-glance stat overview, icon card headers, grouped
policy fields, and a policy + preview split layout. Behaviour and all existing
`data-admin-signup-*` mount points are preserved.

## Scope

- Client: `index.html`, `src/app/admin-page.ts`, `src/styles.css`, `src/app/index-html.test.ts`
- Reuse: `RegistrationSettings`, `renderSignupPreview`, `populateSignupSettings`,
  `renderSignupFormPreview`, `allUsers`, `.stat-grid`, `.card-icon`, `.admin-system-group-title`

## Checklist

- [x] Inspect current signup markup, styles, and logic
- [x] Stat overview tiles: registration status, capacity, max accounts, rate limit, domains
- [x] Icon headers on Public registration, Signup link, Signup policy, Preview cards
- [x] Signup link + copy feedback kept intact
- [x] Policy + Preview split grid (`admin-signup-policy-grid`), stacks on narrow screens
- [x] Recent self-registrations card kept full width with card-actions toolbar
- [x] `renderSignupStats()` fills tiles and reacts to form edits via `renderSignupFormPreview()`
- [x] All existing `data-admin-signup-*` markers preserved (relocated, not removed)
- [x] Tests extended for `admin-signup-stats`, `admin-signup-policy-grid`, and stat markers
- [x] Layout responsive (stats wrap, policy/preview stack)

## Verification results

- `npm run typecheck` — pass
- `npm run lint` — pass
- `npm test -- --reporter=dot` — 230 passed, 0 failed
- `npm run build` — pass (`main-UMURTSXR.js`, `styles-IOSK3Z4L.css`)

---

# PayNote — Reset Password Modal Refresh

Restyle and restructure the admin Reset password modal into a clearer, more
trustworthy flow: icon header, account target chip, monospace password field
with a one-click generator, and a policy hint callout. Existing reset behaviour
and endpoints are unchanged.

## Scope

- Client: `index.html`, `src/app/admin-page.ts`, `src/styles.css`, `src/app/index-html.test.ts`
- Reuse: `.modal-card`, `.button`, `.field`, `.form-actions`, `crypto.getRandomValues`

## Checklist

- [x] Icon header (`#icon-lock`) with title and description
- [x] Account target chip shows the email being reset (`data-admin-reset-email`)
- [x] Password field in monospace with a Generate button (`data-admin-reset-generate`)
- [x] Generator produces a 15-char temp password guaranteed to include letters and digits
- [x] Policy hint callout (`#icon-shield`) replaces the plain field hint
- [x] Cancel / Reset password actions preserved with existing data attributes
- [x] Reset error and submit states still wired to the existing submit handler
- [x] Tests extended for the reset modal markers

## Verification results

- `npm run typecheck` — pass
- `npm run lint` — pass
- `npm test -- --reporter=dot` — 231 passed, 0 failed
- `npm run build` — pass (`main-DSGMVAEP.js`, `styles-OSREETXN.css`)

---

# PayNote — Forced Password Change Screen

Update the "Password reset required" screen shown after signing in with a
temporary password. Relabel the current field as the temporary password, add an
explicit New / Confirm New Password pair with placeholders, and enforce a match.

## Scope

- Client: `src/main.ts` (`renderPasswordReset`)
- Reuse: `.auth-card`, `.auth-form`, `.auth-notice`, `.field`, `.form-error`, `.auth-submit`

## Checklist

- [x] Relabel current field to "Temporary password" with placeholder
- [x] "New Password" with "Enter new password" placeholder
- [x] "Confirm New Password" with "Re-enter new password" placeholder
- [x] Requirements notice (8+ chars, letter + number)
- [x] Client-side validation rejects mismatched passwords before submit
- [x] Existing change-password endpoint and sign-out behaviour preserved

## Verification results

- `npm run typecheck` — pass
- `npm run lint` — pass
- `npm test -- --reporter=dot` — 231 passed, 0 failed
- `npm run build` — pass (`main-TQBDYRJK.js`, `styles-VFPVF6SU.css`)

---

# PayNote — Inline Customer/Property Creation Fix

Fix the receipt form showing "Customer creation is unavailable." when adding a
customer (or property) inline. `createReceiptPage` defaulted the loaders to the
services but not the create handlers, so they were always `undefined` unless
tests injected them.

## Change

- `src/app/receipt-page.ts` — default `createCustomer` to `customerService.createCustomer`
  and `createProperty` to `propertyService.createProperty`.

## Verification results

- `npm run typecheck` — pass
- `npm run lint` — pass
- `npm test -- --reporter=dot` — 231 passed, 0 failed
- `npm run build` — pass (`main-4FEBQ7TF.js`, `styles-WT3EBFDZ.css`)
