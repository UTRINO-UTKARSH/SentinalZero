// Protects the API (and the paid Scrapingdog / Groq credits behind it):
//   - API token: when SZ_API_TOKEN is set, every /api route except /api/health needs it
//     (the Vite dev proxy / your reverse proxy adds it, so it never ships in browser code)
//   - Origin allow-list: browser requests from any other site are refused (403)
//   - rate limits per client: a general limit, and a tighter one for routes that spend credits
//   - security headers on every response
import { timingSafeEqual } from 'node:crypto'
import { HttpError } from './scrapingdog.js'

export const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
  'Cache-Control': 'no-store',
}

export const isLoopback = (host) => ['127.0.0.1', '::1', 'localhost'].includes(String(host))

function sameToken(a, b) {
  const x = Buffer.from(String(a))
  const y = Buffer.from(String(b))
  return x.length === y.length && timingSafeEqual(x, y)
}

export function createGuard({ token = '', allowedOrigins = [], trustProxy = false, proxyHops = 1, limits = {}, now = () => Date.now() } = {}) {
  const origins = new Set(allowedOrigins.map((o) => o.trim().replace(/\/$/, '')).filter(Boolean))
  const LIMITS = { default: { perMinute: 120 }, expensive: { perMinute: 20 }, ...limits }
  const buckets = new Map() // `${bucket}|${client}` -> { tokens, at }

  // X-Forwarded-For is whatever the caller sent, plus what each proxy appended. Only our own website proxy
  // (it holds the site token) may name the visitor in the first entry; for anyone else, count from the end.
  const clientOf = (req, viaSite) => {
    const chain = trustProxy ? String(req.headers['x-forwarded-for'] ?? '').split(',').map((s) => s.trim()).filter(Boolean) : []
    if (!chain.length) return req.socket?.remoteAddress ?? 'unknown'
    return viaSite ? chain[0] : chain[Math.max(0, chain.length - proxyHops)]
  }

  function take(bucket, client) {
    const { perMinute } = LIMITS[bucket]
    const key = `${bucket}|${client}`
    const t = now()
    const b = buckets.get(key) ?? { tokens: perMinute, at: t }
    b.tokens = Math.min(perMinute, b.tokens + ((t - b.at) / 60_000) * perMinute)
    b.at = t
    if (b.tokens < 1) {
      buckets.set(key, b)
      return Math.ceil(((1 - b.tokens) / perMinute) * 60)
    }
    b.tokens -= 1
    buckets.set(key, b)
    if (buckets.size > 10_000) buckets.delete(buckets.keys().next().value)
    return 0
  }

  // Throws HttpError if the request must be refused. Returns { site } = whether it carried the site token.
  // access: 'site'   (default) only the website's proxy / an admin with SZ_API_TOKEN
  //         'user'   a logged-in user (checked by the server); the site token is optional
  //         'public' anyone (still rate-limited)
  return function guard(req, pathname, { expensive = false, access = 'site' } = {}) {
    const origin = req.headers.origin
    if (origin && !origins.has(origin)) throw new HttpError(403, 'This origin is not allowed to use the SentinalZero API')
    const auth = String(req.headers.authorization ?? '')
    const bearer = auth.startsWith('Bearer ') ? auth.slice(7) : ''
    const given = req.headers['x-sz-token'] ?? (bearer && !bearer.startsWith('szu_') ? bearer : '')
    const site = !token || (Boolean(given) && sameToken(given, token))
    if (access === 'site' && pathname !== '/api/health' && !site) throw new HttpError(401, 'Missing or wrong API token')
    const client = clientOf(req, Boolean(token) && site)
    for (const bucket of expensive ? ['default', 'expensive'] : ['default']) {
      const wait = take(bucket, client)
      if (wait) throw Object.assign(new HttpError(429, `Too many requests — try again in ${wait}s`), { retryAfter: wait })
    }
    return { site }
  }
}
