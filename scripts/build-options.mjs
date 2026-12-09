import { readFileSync } from 'node:fs'

const packageJson = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
)

const DEFAULT_API_BASE = 'https://paynote-api.needevery.in'

// guchho leaves `import.meta.env` untouched by default, so bake the public
// VITE_* values into the bundle with a `define`. Only non-secret values are
// ever exposed here — the API holds all secrets server-side on Homedroid.
function publicEnv() {
  const env = {}

  for (const [key, value] of Object.entries(process.env)) {
    if (key.startsWith('VITE_') && typeof value === 'string') {
      env[key] = value
    }
  }

  if (!env.VITE_PAYNOTE_MODE) {
    env.VITE_PAYNOTE_MODE = 'offline'
  }

  if (env.VITE_PAYNOTE_MODE === 'selfhosted' && !env.VITE_PAYNOTE_API_BASE) {
    env.VITE_PAYNOTE_API_BASE = DEFAULT_API_BASE
  }

  return env
}

export const buildOptions = {
  entrypoints: [
    'index.html',
    { in: 'src/db/sqlite.worker.ts', out: 'sqlite.worker' },
  ],
  outdir: 'dist',
  format: 'esm',
  loader: {
    '.wasm': 'file',
    '.webmanifest': 'file',
  },
  define: {
    __APP_VERSION__: JSON.stringify(packageJson.version),
    'import.meta.env': JSON.stringify(publicEnv()),
  },
  minify: true,
}
