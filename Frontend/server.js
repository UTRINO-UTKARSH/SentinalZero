// Production server for the frontend (no dependencies; Node 22+).
//   - serves the built site from dist/ (single-page app: unknown paths get index.html)
//   - forwards /api/* to the SentinalZero backend and adds the API token on the server side,
//     so the token is never in browser code
//   - only accepts /api calls from its own pages (same-origin), and sends security headers
//
// Env: SZ_BACKEND_URL (e.g. https://sentinalzero-s71i.onrender.com), SZ_API_TOKEN, PORT.
// Locally: npm run build && npm run serve  (reads .env.local)
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, normalize, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('.', import.meta.url))
const DIST = resolve(root, 'dist')

// .env.local for local runs (on Render the variables come from the dashboard)
for (const f of ['.env.local', '.env']) {
  const p = join(root, f)
  if (!existsSync(p)) continue
  for (const line of readFileSync(p, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line)
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '')
  }
}

const BACKEND = (process.env.SZ_BACKEND_URL || 'http://localhost:8787').replace(/\/$/, '')
const TOKEN = process.env.SZ_API_TOKEN || ''
const PORT = Number(process.env.PORT || 4173)
const HOST = process.env.RENDER || process.env.HOST === '0.0.0.0' ? '0.0.0.0' : process.env.HOST || '127.0.0.1'
const MAX_BODY = 8 * 1024 * 1024

if (!existsSync(join(DIST, 'index.html'))) {
  console.error('dist/index.html not found: run `npm run build` first.')
  process.exit(1)
}
if (!TOKEN) console.warn('! SZ_API_TOKEN is not set: the backend will answer 401 to every /api call.')

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
}

const CSP = [
  "default-src 'self'",
  "script-src 'self' https://*.clerk.accounts.dev https://*.clerk.com https://challenges.cloudflare.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: https:",
  "font-src 'self' data:",
  "connect-src 'self' https://hn.algolia.com https://*.clerk.accounts.dev https://*.clerk.com https://clerk-telemetry.com",
  "frame-src 'self' https://challenges.cloudflare.com; worker-src 'self' blob:; object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ')

const SECURITY = {
  'Content-Security-Policy': CSP,
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
}

function sendJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...SECURITY })
  res.end(JSON.stringify(body))
}

// The browser's own origin, as seen through Render's proxy
function selfOrigin(req) {
  const proto = String(req.headers['x-forwarded-proto'] ?? 'http').split(',')[0].trim()
  return `${proto}://${req.headers.host}`
}

async function proxy(req, res, url) {
  // same-origin only: other websites can't use this proxy (and the token it adds)
  const origin = req.headers.origin
  if (origin && origin !== selfOrigin(req)) return sendJson(res, 403, { error: 'Cross-origin requests are not allowed' })
  if (req.method !== 'GET' && req.method !== 'POST') return sendJson(res, 405, { error: 'Method not allowed' })

  let body
  if (req.method === 'POST') {
    const chunks = []
    let size = 0
    for await (const c of req) {
      size += c.length
      if (size > MAX_BODY) return sendJson(res, 413, { error: 'Request too large' })
      chunks.push(c)
    }
    body = Buffer.concat(chunks)
  }

  const headers = { Accept: 'application/json' }
  if (req.headers['content-type']) headers['Content-Type'] = req.headers['content-type']
  if (TOKEN) headers['X-SZ-Token'] = TOKEN
  // the signed-in user's session token, which the backend verifies
  if (/^Bearer ey[\w-]+\.ey[\w-]+\.[\w-]+$/.test(req.headers.authorization ?? '')) headers.Authorization = req.headers.authorization
  // the real visitor, so the backend's per-client rate limit isn't shared by everyone
  // the last entry is the one the hosting platform appended; earlier ones are whatever the caller sent
  const client = String(req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? '').split(',').at(-1).trim()
  if (client) headers['X-Forwarded-For'] = client

  try {
    const r = await fetch(BACKEND + url.pathname + url.search, { method: req.method, headers, body, redirect: 'manual', signal: AbortSignal.timeout(120_000) })
    const out = Buffer.from(await r.arrayBuffer())
    const extra = {}
    for (const h of ['content-type', 'retry-after']) if (r.headers.get(h)) extra[h] = r.headers.get(h)
    res.writeHead(r.status, { 'Cache-Control': 'no-store', ...SECURITY, ...extra })
    res.end(out)
  } catch (e) {
    // the free Render plan sleeps when idle; the first call can take ~a minute
    sendJson(res, 502, { error: `Backend unreachable (${e.name === 'TimeoutError' ? 'timed out — it may be waking up, try again' : 'network error'})` })
  }
}

function serveFile(req, res, url) {
  let path
  try {
    path = normalize(join(DIST, decodeURIComponent(url.pathname)))
  } catch {
    return sendJson(res, 400, { error: 'Bad path' })
  }
  if (path !== DIST && !path.startsWith(DIST + sep)) return sendJson(res, 403, { error: 'Forbidden' }) // no ../ escapes
  let file = path
  if (!existsSync(file) || statSync(file).isDirectory()) file = join(DIST, 'index.html') // SPA routes like /dashboard/news
  const isAsset = file.includes(`${sep}assets${sep}`) // hashed file names: cache forever
  res.writeHead(200, {
    'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream',
    'Cache-Control': isAsset ? 'public, max-age=31536000, immutable' : 'no-cache',
    ...SECURITY,
  })
  if (req.method === 'HEAD') return res.end()
  createReadStream(file).pipe(res)
}

createServer((req, res) => {
  const url = new URL(req.url, 'http://x')
  if (url.pathname === '/api' || url.pathname.startsWith('/api/')) return proxy(req, res, url)
  if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { error: 'Method not allowed' })
  serveFile(req, res, url)
}).listen(PORT, HOST, () => console.log(`SentinalZero frontend on http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT} → API ${BACKEND}${TOKEN ? ' (token set)' : ''}`))
