# PayNote — Registration Settings Upgrade

Expand admin registration settings from a single toggle into a full signup policy, backed by the existing `app_settings` KV store. No new tables or dependencies.

## Scope

- Repository: `paynote`
- Server: `server/src/admin.ts`, `server/src/index.ts`, `server/src/api.integration.ts`
- Client: `index.html`, `src/app/admin-page.ts`, `src/main.ts`, `src/styles.css`, `src/app/index-html.test.ts`
- Reuse: `app_settings`, `logAdminAction`, `src/utils/csv.ts`, existing auth session/config payloads

## Status legend

- `[ ]` Not started
- `[~]` In progress
- `[x]` Done and verified

---

## 1. Data model (`server/src/admin.ts`)

Keys in `app_settings`:

| Key | Type | Default | Validation |
|---|---|---|---|
| `public_signup_enabled` | boolean | `true` | existing |
| `signup_notice` | string | `''` | trim, max 500 |
| `signup_allowed_domains` | JSON string[] | `[]` | lowercase, strip `@`, domain regex, max 50 |
| `signup_max_users` | int | `0` | 0–100000 |
| `signup_rate_limit_per_hour` | int | `10` | 1–1000 |

- [x] Add `RegistrationSettings` type with computed `registrationOpen`
- [x] Add parse/validate + get/set helpers for each field
- [x] `getAdminSettings()` returns all fields
- [x] `getPublicSettings()` returns enabled, `registrationOpen`, notice, allowed domains only

## 2. Server endpoints (`server/src/index.ts`)

- [x] `GET /api/admin/settings` returns full admin settings
- [x] `PUT /api/admin/settings` accepts partial fields, validates, logs changed keys
- [x] Keep single-boolean PUT backward compatible
- [x] Register route enforces: configured rate limit → enabled → allowed domains → max cap
- [x] `/api/auth/config` + session expose public registration fields
- [x] Return clear 403/429 messages

## 3. Registration Settings UI (`index.html`)

- [x] Status card: toggle, state badge, open/closed hint
- [x] Signup link card with copy button + status
- [x] Policy form: notice, allowed domains, max accounts, rate limit, Save
- [x] Recent self-registrations card with count + refresh
- [x] Preview card of what new users see

## 4. Admin logic (`src/app/admin-page.ts`)

- [x] Selectors for all new controls
- [x] `load()` populates toggle, badge, link, policy fields, preview
- [x] Toggle confirms before disabling
- [x] Copy link with clipboard + fallback
- [x] Policy form PUT + inline error + success
- [x] `loadSignupActivity()` filters `user.self_register`, maps emails, counts today/7 days
- [x] Refresh signup activity; load on `/admin/signup` route

## 5. Auth screen (`src/main.ts`)

- [x] Extend `AuthConfig` with `registrationOpen`, `signupNotice`, `allowedEmailDomains`
- [x] Pass registration object into `renderServerAuth`
- [x] Render signup notice (text only)
- [x] Show allowed-domain hint and closed/disabled states
- [x] Gate "Create account" on `registrationOpen`

## 6. Styles (`src/styles.css`)

- [x] `.admin-signup-grid`, `.admin-copy-row`, `.admin-signup-preview`
- [x] `.auth-notice`
- [x] Responsive stacking at `max-width: 600px`

## 7. Tests

- [x] `server/src/api.integration.ts`: settings defaults, policy persistence, public exposure, domain allow/deny, cap closure, cleanup
- [x] `src/app/index-html.test.ts`: new `data-admin-signup-*` mount points

## 8. Verification

- [x] `npm run typecheck`
- [x] `npm run lint`
- [x] `npm test -- --reporter=dot`
- [x] `npm run build`
- [x] `npm --prefix server run typecheck`
- [x] `npm run server:test`
- [ ] Manual: toggle confirm, copy link, save policy, auth-screen copy (API domain/cap rejection covered by integration tests)

## Acceptance criteria

- [x] Existing single-toggle PUT still works
- [x] Notice/domains/cap/rate persist and reload
- [x] Disallowed domain and reached cap reject self-registration
- [x] Public config never exposes cap/rate internals beyond `registrationOpen`
- [x] Notice rendered as text (no HTML injection)
- [x] Admin-created users are unaffected by signup policy

## Verification results

- `npm run typecheck` — pass
- `npm run lint` — pass
- `npm test -- --reporter=dot` — 229 passed, 0 failed
- `npm run build` — pass (`main-65USXYR3.js`, `styles-6YQZ4OWY.css`)
- `npm --prefix server run typecheck` — pass
- `npm run server:test` — pass (`api integration ok`)
- Side fixes: `server/src/sqlite-shim.ts` bind typing; integration audit payload assertion (`events`); admin workspace-data error assertion (string payload)

## Follow-ups (not in this change)

- Admin approval (`pending` status)
- Invite-only tokens
- Terms/consent acceptance
- Email verification
