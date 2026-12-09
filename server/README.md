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
