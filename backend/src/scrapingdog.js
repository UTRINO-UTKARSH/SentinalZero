// Scrapingdog client with a pool of API keys.
//   - spreads calls across keys (most remaining credits first, then least used today)
//   - per-key daily credit budget; credits are reserved before a call and refunded on failure
//   - on 401 / 402 / 403 / 429 it parks that key and retries the same request with the next one
//   - shared response cache + in-flight de-duplication, so the same search is never paid twice
// Docs: https://www.scrapingdog.com/documentation/

import { createHash } from 'node:crypto'

const BASE = 'https://api.scrapingdog.com'
const keyId = (key) => createHash('sha256').update(key).digest('hex').slice(0, 16)

// Credits per successful request (from Scrapingdog's docs)
export const COST = {
  google: 5, // Google Search API
  google_news: 5, // Google News Search API
  'x/post': 5, // X Post Scraper API
  scrape: 1, // Web Scraping API, rotating proxy, no JS rendering
}

const STATUS_TEXT = {
  400: 'bad request parameters',
  401: 'invalid or missing API key',
  402: 'out of credits',
  403: 'plan does not include this API, or out of credits',
  404: 'not found',
  410: 'target returned no content',
  429: 'rate limit reached',
}

// How long a key is parked after each kind of failure. scope '*' = every API, otherwise just that API.
const PENALTY = {
  401: { scope: '*', ms: 24 * 36e5, reason: 'invalid key' },
  402: { scope: '*', ms: 6 * 36e5, reason: 'out of credits' },
  403: { scope: 'path', ms: 6 * 36e5, reason: 'API not in plan or out of credits' },
  429: { scope: '*', ms: 60_000, reason: 'rate limited' },
}

export class HttpError extends Error {
  constructor(status, message, upstreamStatus) {
    super(message)
    this.status = status
    this.upstreamStatus = upstreamStatus
  }
}

const today = () => new Date().toISOString().slice(0, 10)

// "k1,k2" / "k1 k2" / one per line -> ["k1","k2"]
export const parseKeys = (...values) => [...new Set(values.flatMap((v) => String(v ?? '').split(/[\s,;]+/)).filter(Boolean))]

export class Scrapingdog {
  constructor({ apiKeys = [], apiKey, dailyCreditLimit = 100, cacheMinutes = 30, fetchImpl = fetch, log = console } = {}) {
    this.keys = parseKeys(...apiKeys, apiKey).map((key, i) => ({
      key,
      label: `key ${i + 1} (…${key.slice(-4)})`,
      day: today(),
      used: 0,
      remaining: null, // from the Account API, when available
      plan: null,
      blocked: new Map(), // scope ('*' or api path) -> { until, reason }
    }))
    this.dailyCreditLimit = dailyCreditLimit
    this.ttl = cacheMinutes * 60_000
    this.fetch = fetchImpl
    this.log = log
    this.cache = new Map() // request -> { at, promise }
  }

  get configured() {
    return this.keys.length > 0
  }

  // path: 'google' | 'google_news' | 'x/post' | 'scrape'. Returns { data, cached }.
  // fresh=true skips a cached result (used by the Refresh button) but still updates the cache.
  async call(path, params, { json = true, fresh = false } = {}) {
    if (!this.configured) throw new HttpError(503, 'No Scrapingdog API key is set on the server')

    const id = `${path}?${new URLSearchParams(params)}` // no api_key: results are shared across keys
    const hit = this.cache.get(id)
    if (hit && Date.now() - hit.at < this.ttl && !fresh) return { data: await hit.promise, cached: true }

    const promise = this.#withRotation(path, params, json, COST[path] ?? 5)
    this.cache.set(id, { at: Date.now(), promise })
    try {
      return { data: await promise, cached: false }
    } catch (e) {
      this.cache.delete(id) // don't cache failures
      throw e
    }
  }

  async #withRotation(path, params, json, cost) {
    const tried = new Set()
    let lastError = null
    for (;;) {
      const k = this.#pick(path, cost, tried)
      if (!k) throw lastError ?? new HttpError(429, this.#exhaustedMessage(cost))
      tried.add(k)
      k.used += cost // reserve, so concurrent calls can't overshoot the budget
      try {
        const data = await this.#request(k.key, path, params, json)
        if (k.remaining != null) k.remaining -= cost
        return data
      } catch (e) {
        k.used -= cost // Scrapingdog only charges successful requests
        lastError = e
        const p = PENALTY[e.upstreamStatus]
        if (!p) throw e // a problem with the request itself: another key won't help
        k.blocked.set(p.scope === '*' ? '*' : path, { until: Date.now() + p.ms, reason: p.reason })
        this.log.warn?.(`Scrapingdog ${k.label}: ${p.reason} on ${path}; trying the next key`)
      }
    }
  }

  #roll(k) {
    const d = today()
    if (k.day !== d) {
      k.day = d
      k.used = 0
    }
  }

  #blockedFor(k, scope) {
    const b = k.blocked.get(scope)
    if (b && b.until <= Date.now()) k.blocked.delete(scope)
    return k.blocked.has(scope) ? k.blocked.get(scope) : null
  }

  #usable(k, path, cost) {
    this.#roll(k)
    if (this.#blockedFor(k, '*') || this.#blockedFor(k, path)) return false
    if (k.used + cost > this.dailyCreditLimit) return false
    if (k.remaining != null && k.remaining < cost) return false
    return true
  }

  #pick(path, cost, tried) {
    const left = (k) => k.remaining ?? Number.MAX_SAFE_INTEGER
    return this.keys
      .filter((k) => !tried.has(k) && this.#usable(k, path, cost))
      .sort((a, b) => left(b) - left(a) || a.used - b.used)[0]
  }

  #exhaustedMessage(cost) {
    const why = this.keys.map((k) => {
      const b = this.#blockedFor(k, '*')
      if (b) return `${k.label}: ${b.reason}`
      if (k.remaining != null && k.remaining < cost) return `${k.label}: no credits left`
      if (k.used + cost > this.dailyCreditLimit) return `${k.label}: daily budget reached`
      return `${k.label}: unavailable for this API`
    })
    return `All ${this.keys.length} Scrapingdog keys are out of budget or blocked (${why.join('; ')}). Daily budget is ${this.dailyCreditLimit} credits per key (SCRAPINGDOG_DAILY_CREDIT_LIMIT).`
  }

  async #request(key, path, params, json) {
    const url = new URL(`${BASE}/${path}`)
    url.searchParams.set('api_key', key)
    for (const [k, v] of Object.entries(params)) if (v != null && v !== '') url.searchParams.set(k, String(v))

    let res
    try {
      res = await this.fetch(url, { signal: AbortSignal.timeout(65_000) })
    } catch (e) {
      // never include the URL in errors: it carries the API key
      throw new HttpError(504, `Scrapingdog ${path} unreachable (${e.name === 'TimeoutError' ? 'timed out' : 'network error'})`)
    }
    if (!res.ok) throw new HttpError(502, `Scrapingdog ${path} failed: ${res.status} ${STATUS_TEXT[res.status] ?? ''}`.trim(), res.status)
    return json ? res.json() : res.text()
  }

  // Account API (GET /account): remaining credits per key. The docs show two response shapes,
  // so accept either `remainingApiCredits` or `requestLimit - requestUsed`.
  async refreshAccounts() {
    await Promise.all(
      this.keys.map(async (k) => {
        try {
          const res = await this.fetch(`${BASE}/account?api_key=${encodeURIComponent(k.key)}`, { signal: AbortSignal.timeout(15_000) })
          if (res.status === 401) {
            k.blocked.set('*', { until: Date.now() + PENALTY[401].ms, reason: 'invalid key' })
            return
          }
          // Observed live: /account answers 400 for keys it doesn't recognise. Flag it, but don't block
          // the key: the search APIs give the definitive 401 if it really is invalid.
          if (!res.ok) {
            k.note = `Account API returned ${res.status}${res.status === 400 ? ': key not recognised, check it was copied in full' : ''}`
            return
          }
          k.note = null
          const d = await res.json()
          const rem = d.remainingApiCredits ?? (d.requestLimit != null && d.requestUsed != null ? d.requestLimit - d.requestUsed : null)
          k.remaining = Number.isFinite(Number(rem)) && rem !== null ? Number(rem) : null
          k.plan = d.pack ?? null
        } catch {
          /* keep the last known value */
        }
      }),
    )
    return this.stats()
  }

  // Daily usage per key, so the budget survives a restart. Keys are identified by a hash, never stored.
  usageSnapshot() {
    return Object.fromEntries(this.keys.map((k) => (this.#roll(k), [keyId(k.key), { day: k.day, used: k.used }])))
  }

  restoreUsage(snap) {
    for (const k of this.keys) {
      const s = snap?.[keyId(k.key)]
      if (s && s.day === today() && Number.isFinite(s.used)) k.used = Math.max(k.used, s.used)
    }
  }

  stats() {
    const perKey = this.keys.map((k) => {
      this.#roll(k)
      const b = this.#blockedFor(k, '*')
      const status = b ? b.reason : k.remaining != null && k.remaining <= 0 ? 'no credits left' : k.used >= this.dailyCreditLimit ? 'daily budget reached' : 'active'
      return { label: k.label, usedToday: k.used, remaining: k.remaining, plan: k.plan, status, note: k.note ?? null }
    })
    const known = perKey.filter((k) => k.remaining != null)
    return {
      configured: this.configured,
      keys: this.keys.length,
      activeKeys: perKey.filter((k) => k.status === 'active').length,
      creditsUsedToday: perKey.reduce((s, k) => s + k.usedToday, 0),
      dailyCreditLimit: this.dailyCreditLimit * this.keys.length,
      dailyCreditLimitPerKey: this.dailyCreditLimit,
      remainingCredits: known.length ? known.reduce((s, k) => s + Math.max(0, k.remaining), 0) : null,
      perKey,
    }
  }
}
