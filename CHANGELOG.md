# Changelog

All notable changes to PayNote are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Security

- Enforced per-user workspace isolation on the self-hosted server
  (`workspace_id = user id`). All reads, writes, deletes, exports, restores, and
  backups are scoped to the authenticated account; cross-account record ids can
  no longer be read, modified, deleted, exported, or restored.
- Removed the mutable global `profile`; profile is now resolved per request and
  validated, so concurrent requests cannot leak profile state between users.
- Admin endpoints now require the caller's email to be listed in
  `PAYNOTE_ADMIN_EMAILS`; unauthorized calls return `403`.
- `PAYNOTE_CORS_ORIGIN=*` is refused (unsafe with credentialed cookies);
  request bodies are size-limited while streaming.
- Customer names are unique (case-insensitive) per workspace/profile on the server.

### Added

- Atomic, last-known-good encrypted persistence in the browser: dual OPFS slots
  with a manifest pointer, write-then-verify before commit, corruption detection
  (`DatabaseCorruptError`) instead of silently treating a damaged store as new,
  and no fallback to stale IndexedDB data when newer OPFS data exists.
- AES-256-GCM encrypted, per-workspace scheduled backups via
  `PAYNOTE_BACKUP_KEY` (runs asynchronously, never writes plaintext).
- Isolation and offline-durability regression tests.

### Changed

- UI wording now follows the runtime mode: self-hosted builds no longer claim
  records are "never uploaded" or stored "only in this browser" (sidebar note,
  dashboard storage card, settings, and foundation status).
- Server receipt create/update (including line items, details, and numbering) run
  in a single transaction.
- Backup export no longer issues one query per receipt (removed N+1).
- Added composite indexes for workspace/profile queries.

### Removed

- Offline↔self-hosted sync scaffolding: removed the always-empty `/api/sync/pull`
  route and the unused `change_log` table.
- Duplicate (shadowed) `ServerStore` methods and the unused `better-sqlite3` dependency.
- Dead code and unused exports across the app, domain, database, and service layers.

## [0.1.0] - 2026-11-03

### Added

- Browser-only receipt and payment manager for small businesses, with separate Business and Individual workspaces.
- SQLite (WASM) data layer persisted as AES-256-GCM ciphertext in IndexedDB, with PBKDF2 PIN key derivation and an in-memory data key.
- Customer management with search, sorting, pagination, detail views, and delete protection for linked receipts.
- Property management with property types, search, sorting, pagination, and linked receipt summaries.
- Receipt engine with categories, category-specific fields, line items, discounts, paise-accurate totals, and amount in words.
- Receipt lifecycle statuses (draft, issued, paid, cancelled) with guarded transitions and collision-safe numbering.
- Receipt history with filters, search, pagination, CSV export, edit, duplicate, delete, and status changes.
- Draft autosave and crash recovery for the receipt form.
- Printable receipt and report layouts with print-only styling and browser print support.
- Dashboard and reports with date-range presets, category/customer/property/payment breakdowns, charts, and CSV export.
- Backup and restore with versioned JSON manifests, merge and replace modes, validation, and rollback.
- Receipt sharing through compact QR links and encrypted share links.
- Settings for business profiles, branding, signatures, receipt defaults, date/number formats, and themes.
- PIN setup, unlock, reset, and lock flows.
- Installable PWA with offline precaching, storage quota warnings, and global error recovery.
- Continuous verification through linting, typechecking, automated tests, and production build checks.
