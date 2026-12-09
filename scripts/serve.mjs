import { createReadStream, statSync } from 'node:fs'
import { createServer, request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { extname, join, normalize, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../dist', import.meta.url))
const host = process.env.HOST || '0.0.0.0'
const requestedPort = Number(process.env.PORT ?? 3000)
const port = Number.isInteger(requestedPort) && requestedPort > 0 ? requestedPort : 3000
const apiProxy = process.env.PAYNOTE_API_ORIGIN || ''

const MIME_TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json',
  '.webp': 'image/webp',
}

function sendFile(request, response, filePath, statusCode) {
  const extension = extname(filePath).toLowerCase()
  const name = filePath.slice(filePath.lastIndexOf(sep) + 1)
  const cacheControl =
    filePath.includes(`${sep}assets${sep}`)
      ? 'public, max-age=31536000, immutable'
      : name === 'index.html' || name === 'sw.js'
        ? 'no-cache'
        : 'public, max-age=3600'

  response.writeHead(statusCode, {
    'Content-Type': MIME_TYPES[extension] ?? 'application/octet-stream',
    'Cache-Control': cacheControl,
    'X-Content-Type-Options': 'nosniff',
  })

  if (request.method === 'HEAD') {
    response.end()
    return
  }

  createReadStream(filePath).pipe(response)
}

function isFile(filePath) {
  try {
    return statSync(filePath).isFile()
  } catch {
    return false
  }
}

function insideRoot(filePath) {
  const withSeparator = root.endsWith(sep) ? root : `${root}${sep}`
  return filePath === root || filePath.startsWith(withSeparator)
}

function proxyApi(request, response) {
  if (!apiProxy) return false
  const url = new URL(request.url ?? '/', 'http://localhost')
  if (!url.pathname.startsWith('/api/')) return false

  const target = new URL(apiProxy)
  const client = target.protocol === 'https:' ? httpsRequest : httpRequest
  const headers = { ...request.headers, host: target.host }
  const upstream = client(
    {
      protocol: target.protocol,
      hostname: target.hostname,
      port: target.port || (target.protocol === 'https:' ? 443 : 80),
      method: request.method,
      path: `${url.pathname}${url.search}`,
      headers,
    },
    (upstreamRes) => {
      response.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers)
      upstreamRes.pipe(response)
    },
  )
  upstream.on('error', () => {
    if (!response.headersSent) response.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' })
    response.end(JSON.stringify({ ok: false, error: 'API proxy unavailable' }))
  })
  request.pipe(upstream)
  return true
}

function serve(request, response) {
  if (proxyApi(request, response)) return

  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { Allow: 'GET, HEAD' })
    response.end()
    return
  }

  let pathname

  try {
    pathname = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname)
  } catch {
    response.writeHead(400)
    response.end('Bad Request')
    return
  }

  const relative = normalize(pathname).replace(/^([/\\])+/, '')
  const candidate = resolve(join(root, relative))
  const indexPath = join(root, 'index.html')

  if (insideRoot(candidate) && isFile(candidate)) {
    sendFile(request, response, candidate, 200)
    return
  }

  if (pathname.endsWith('/')) {
    const indexInDirectory = join(candidate, 'index.html')

    if (insideRoot(indexInDirectory) && isFile(indexInDirectory)) {
      sendFile(request, response, indexInDirectory, 200)
      return
    }
  }

  if (extname(pathname) === '' && isFile(indexPath)) {
    sendFile(request, response, indexPath, 200)
    return
  }

  response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
  response.end('Not Found')
}

const server = createServer(serve)

server.listen(port, host, () => {
  console.log(`PayNote: serving ${root}`)
  console.log(`PayNote: http://${host}:${port}`)
})

const shutdown = () => {
  server.close(() => {
    process.exit(0)
  })
}

process.once('SIGINT', shutdown)
process.once('SIGTERM', shutdown)
