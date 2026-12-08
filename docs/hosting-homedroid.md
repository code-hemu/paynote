# Hosting PayNote on HomeDroid (Android) with Tailscale HTTPS

PayNote builds to a fully static `dist/`. It has no backend; records stay in each
browser's encrypted IndexedDB. "Hosting" means serving those files over HTTPS.

## HomeDroid settings

| Field | Value |
| --- | --- |
| Build command | `npm run build:deploy` |
| Start command | `npm run start` |
| Port | `3000` |

`npm run build:deploy` skips `tsc` and does not call the native `guchho` CLI, so
it works on Android where the Linux/glibc native binaries may not run. `guchho`
uses the pure-WASM engine (`@guchho/wasm`) instead.

`npm run start` runs `scripts/serve.mjs`, a zero-dependency static server that
reads `PORT` (default `3000`) and `HOST` (default `0.0.0.0`) and serves `dist/`.

Keep `npm run build` for CI; it still runs the full typecheck.

## HTTPS is required

The app uses Web Crypto (`crypto.subtle`) for PIN derivation and AES-256-GCM.
Browsers only expose it in a **secure context**, so opening
`http://192.168.31.42:3000` from another device loads the UI but breaks the PIN
and encryption. Use one of:

- **Tailscale Serve (recommended)** — a real HTTPS certificate on a private
  `*.ts.net` URL, reachable only from your tailnet.
- A HomeDroid HTTPS/domain feature, if available.
- `http://localhost:3000` — works only on the phone itself, because `localhost`
  is treated as a secure context. Other LAN devices still need HTTPS.

### Tailscale Serve

1. In the Tailscale admin console, enable **MagicDNS** and **HTTPS certificates**.
2. On the device, run `tailscale serve --bg http://127.0.0.1:3000`.
3. Open `https://<machine>.<tailnet>.ts.net` from any device on your tailnet.

Install the PWA from the `https://` URL so the service worker can register.

## Verifying the server

```sh
curl -I http://127.0.0.1:3000/
curl -I http://127.0.0.1:3000/sw.js
curl -I http://127.0.0.1:3000/sqlite.worker.js
curl -I http://127.0.0.1:3000/assets/<hashed>.wasm
```

Each should return `200` with the correct `Content-Type`. Hashed assets under
`/assets/` are cached as immutable, while `index.html` and `sw.js` are `no-cache`.

## Notes

- Each browser keeps its own encrypted data. This hosts the app, not a shared
  multi-user database.
- `scripts/serve.mjs` falls back to `index.html` for extensionless routes, so
  shared receipt links keep working.
- Clearing browser storage deletes records. Export a backup from Backup &
  Restore regularly.
