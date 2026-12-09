# PayNote Server (Self-Hosted)

Minimal Vaultwarden-style backend for PayNote (self-hosted edition).

## Run (Node 22+)

```sh
cd server
cp .env.example .env
npm run dev
```

## Docker

```sh
docker compose -f server/docker-compose.yml up --build
```

## Single deployment (Homedroid / one process host)
Build UI in self-hosted mode, then run UI+API together (UI serves on `PORT`, API on `PAYNOTE_API_PORT`, `/api` proxied):

```sh
VITE_PAYNOTE_MODE=selfhosted npm run build
PAYNOTE_EMBED_API=true PAYNOTE_API_ORIGIN=http://127.0.0.1:8787 PAYNOTE_DB_PATH=./data/paynote.sqlite PORT=3000 npm run start
```

Persistent storage: keep `PAYNOTE_DB_PATH` (and optional `PAYNOTE_BACKUP_DIR`) on a mounted volume.
HTTPS: terminate TLS at your reverse proxy and set `PAYNOTE_SECURE_COOKIES=true`.

## Endpoints
- `GET /api/health`
- `POST /api/auth/register` `{ "email": "...", "password": "..." }`
- `POST /api/auth/login`
- `POST /api/auth/logout`
- `GET /api/auth/me`
- `POST /api/db` (auth required) DataStore RPC `{ "method": "...", "params": ... }`
- `POST /api/admin/backup` (auth required) DB snapshot via `VACUUM INTO` (needs `PAYNOTE_BACKUP_DIR`)
- `GET /api/sync/pull?since=0` (auth required, skeleton)

## Security / deploy notes
- Use HTTPS in production (reverse proxy/Caddy/Nginx/Tailscale). Set `PAYNOTE_SECURE_COOKIES=true`.
- Cookies are `HttpOnly` + `SameSite=Lax`; POST API requests reject cross-site `Origin` headers.
- Single-origin deploy: serve web app and proxy `/api/*` to this server (`scripts/serve.mjs` supports `PAYNOTE_API_ORIGIN`).
- Optional split-origin CORS: set `PAYNOTE_CORS_ORIGIN=https://your-app.example`.
- Encryption at rest: place `PAYNOTE_DB_PATH` on an encrypted disk/volume; restrict permissions; never log secrets.
- SQLite DB: `PAYNOTE_DB_PATH` (default `./data/paynote.sqlite`).
- Automatic JSON backups: set `PAYNOTE_BACKUP_DIR` (optional interval/retain envs). Manual DB-native snapshot: `POST /api/admin/backup`.

## GitHub Pages frontend (split-origin)

The frontend is deployed separately to GitHub Pages (`.github/workflows/deploy.yml`)
while this API and its SQLite data stay on Homedroid. To let the Pages app call
the API:

- Set `PAYNOTE_CORS_ORIGIN` to the frontend origin, scheme + host only (no path,
  no trailing slash): `PAYNOTE_CORS_ORIGIN=https://code-hemu.github.io`.
- Set `PAYNOTE_SECURE_COOKIES=true` when the API is behind HTTPS.
- With `PAYNOTE_CORS_ORIGIN` set, cross-origin `POST`s from that origin are
  allowed and the session cookie is issued as `SameSite=None; Secure`, so the
  GitHub Pages frontend can authenticate against the API. Without it the server
  keeps its same-origin-only `SameSite=Lax` behavior.

Applying these means updating the API's env and restarting it once. The frontend
workflow only builds and deploys Pages; it never builds, ships, or restarts this
server, and SQLite/user data never leave Homedroid.

## Reverse proxy (Caddy)
```caddy
paynote.example.com {
  reverse_proxy 127.0.0.1:8787
}
```

## Reverse proxy (Nginx)
```nginx
server {
  listen 443 ssl http2;
  server_name paynote.example.com;
  location / {
    proxy_pass http://127.0.0.1:8787;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto https;
  }
}
```
