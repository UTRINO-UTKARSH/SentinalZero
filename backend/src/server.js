// SentinalZero API. Keeps the Scrapingdog key on the server; the frontend calls /api/*.
import { createServer } from 'node:http'
import { analyzeSource } from './evidence.js'
import { HttpError, parseKeys, Scrapingdog } from './scrapingdog.js'
import { getSignals } from './signals.js'

const env = process.env
const sd = new Scrapingdog({
  apiKeys: parseKeys(env.SCRAPINGDOG_API_KEYS, env.SCRAPINGDOG_API_KEY),
  dailyCreditLimit: Number(env.SCRAPINGDOG_DAILY_CREDIT_LIMIT ?? 100),
  cacheMinutes: Number(env.SCRAPINGDOG_CACHE_MINUTES ?? 30),
})
const ACCOUNT_REFRESH_MIN = Number(env.SCRAPINGDOG_ACCOUNT_REFRESH_MINUTES ?? 30)
const MAX_X_ENRICH = Number(env.SCRAPINGDOG_MAX_X_ENRICH ?? 2)
const PKG = /^@?[a-z0-9][\w.-]{0,213}(\/[\w.-]+)?$/i

const routes = {
  // GET /api/health            (add ?refresh=1 to re-check each key's credits via the Account API)
  '/api/health': async (qs) => ({ ok: true, scrapingdog: qs.get('refresh') ? await sd.refreshAccounts() : sd.stats() }),

  // GET /api/signals?q=chalk&packages=chalk,debug&freshness=m
  '/api/signals': async (qs) => {
    if (!sd.configured) throw new HttpError(503, 'SCRAPINGDOG_API_KEY is not set on the server')
    const q = (qs.get('q') ?? '').slice(0, 120)
    const packages = (qs.get('packages') ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter((s) => PKG.test(s))
      .slice(0, 8)
    const freshness = qs.get('freshness') ?? 'm'
    const ecosystem = qs.get('ecosystem') === 'pypi' ? 'pypi' : 'npm'
    const fresh = qs.get('fresh') === '1' // Refresh button: bypass the cache (costs credits)
    const page = Math.min(Math.max(Number.parseInt(qs.get('page') ?? '0', 10) || 0, 0), 9) // 0-based, max 10 pages
    return getSignals(sd, { q, packages, ecosystem, freshness, maxXEnrich: MAX_X_ENRICH, fresh, page })
  },

  // GET /api/evidence?url=https://github.com/...
  '/api/evidence': async (qs) => {
    const url = qs.get('url')
    if (!url) throw new HttpError(400, 'Missing url')
    return { ...(await analyzeSource(sd, url)), ...sd.stats() }
  },
}

const server = createServer(async (req, res) => {
  const { pathname, searchParams } = new URL(req.url, 'http://localhost')
  const send = (status, body) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
    res.end(JSON.stringify(body))
  }
  const handler = routes[pathname]
  if (!handler) return send(404, { error: 'Not found' })
  if (req.method !== 'GET') return send(405, { error: 'Method not allowed' })
  try {
    send(200, await handler(searchParams))
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500
    if (status === 500) console.error(e)
    send(status, { error: status === 500 ? 'Internal error' : e.message, scrapingdog: sd.stats() })
  }
})

const port = Number(env.PORT ?? 8787)
server.listen(port, '127.0.0.1', async () => {
  console.log(`SentinalZero API on http://localhost:${port}`)
  if (!sd.configured) {
    console.warn('No Scrapingdog key set: /api/signals and /api/evidence will return 503. Copy .env.example to .env and set SCRAPINGDOG_API_KEYS.')
    return
  }
  if (ACCOUNT_REFRESH_MIN > 0) {
    const s = await sd.refreshAccounts()
    setInterval(() => sd.refreshAccounts(), ACCOUNT_REFRESH_MIN * 60_000).unref()
    console.log(`Scrapingdog: ${s.keys} key(s), ${s.activeKeys} active`)
    for (const k of s.perKey) {
      console.log(`  ${k.label}: ${k.status}${k.remaining != null ? `, ${k.remaining} credits left` : ''}${k.plan ? ` (${k.plan})` : ''}`)
      if (k.note) console.warn(`    ! ${k.note}`)
    }
  } else {
    console.log(`Scrapingdog: ${sd.keys.length} key(s)`)
  }
})
