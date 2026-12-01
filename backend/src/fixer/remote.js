// AI for the CLI when the developer has no Groq key (or theirs fails): ask the SentinalZero backend,
// which holds the project owner's key. The backend only runs the CLI's three jobs (fix / brief / ask)
// with its OWN fixed instructions, so the token can't turn it into a general-purpose chatbot.
// Code is redacted and every edit is validated on the developer's machine, exactly as with a local key.
import { HttpError } from '../scrapingdog.js'
import { estimateTokens } from '../groq.js'
import { taskOf } from './prompts.js'

export class RemoteChain {
  constructor({ url, token, fetchImpl = fetch, maxPromptTokens = 3000, onWake = () => {} } = {}) {
    this.url = String(url ?? '').replace(/\/$/, '')
    this.token = token ?? ''
    this.fetch = fetchImpl
    this.maxPromptTokens = maxPromptTokens
    this.onWake = onWake
    this.models = null
    this.used = []
    this.woke = false
  }

  get configured() {
    return Boolean(this.url && this.token)
  }

  get label() {
    return `SentinalZero backend (${this.url.replace(/^https?:\/\//, '')})`
  }

  userBudgetChars(system) {
    return Math.max(0, Math.floor((this.maxPromptTokens - estimateTokens(system)) * 3.5))
  }

  async #call(path, body) {
    // the free hosting plan sleeps when idle: the first call can take ~a minute while it wakes up
    const slow = this.woke ? null : setTimeout(() => this.onWake(), 4000)
    try {
      const res = await this.fetch(`${this.url}${path}`, {
        method: body ? 'POST' : 'GET',
        // a personal account token (szu_…) goes as Bearer; the old shared site token as X-SZ-Token
        headers: { ...(this.token.startsWith('szu_') ? { Authorization: `Bearer ${this.token}` } : { 'X-SZ-Token': this.token }), ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(120_000),
      })
      this.woke = true
      const j = await res.json().catch(() => ({}))
      if (!res.ok) throw new HttpError(res.status, j.error ?? `backend answered ${res.status}`)
      return j
    } catch (e) {
      if (e instanceof HttpError) throw e
      throw new HttpError(504, `SentinalZero backend unreachable (${e.name === 'TimeoutError' ? 'timed out' : e.message})`)
    } finally {
      clearTimeout(slow)
    }
  }

  async chain() {
    this.models ??= (await this.#call('/api/cli/models')).models ?? []
    return this.models
  }

  // Same shape as GroqChain.json; the job is identified from the system prompt and only its name is sent
  async json({ system, user, maxTokens = 1500 }) {
    const task = taskOf(system)
    if (!task) throw new HttpError(400, 'This request is not one of the CLI jobs the backend runs')
    // a quick request first, so "waking up" only shows when the backend is really asleep (not while the AI thinks)
    if (!this.woke) await this.chain()
    const r = await this.#call('/api/cli/complete', { task, user, maxTokens })
    this.used.push({ model: r.model, ok: true })
    return { data: r.data, model: r.model, cached: false, fallbacks: r.fallbacks ?? [] }
  }

  stats() {
    const by = {}
    for (const u of this.used) {
      by[u.model] ??= { ok: 0, failed: 0 }
      by[u.model].ok++
    }
    return { calls: by }
  }
}

// Own key first; if it isn't set or fails (bad key, quota, outage), the backend answers instead.
export class FallbackChain {
  constructor(primary, secondary, { onFallback = () => {} } = {}) {
    this.links = [primary, secondary].filter((c) => c?.configured)
    this.onFallback = onFallback
    this.announced = false
  }

  get configured() {
    return this.links.length > 0
  }

  get maxPromptTokens() {
    return this.links[0]?.maxPromptTokens ?? 3000
  }

  userBudgetChars(system) {
    return Math.min(...this.links.map((l) => l.userBudgetChars(system)))
  }

  async chain() {
    for (const l of this.links) {
      try {
        const m = await l.chain()
        if (m.length) return m
      } catch {
        /* try the next one */
      }
    }
    return []
  }

  async json(req) {
    let last
    for (const [i, l] of this.links.entries()) {
      try {
        const r = await l.json(req)
        return i > 0 ? { ...r, fallbacks: [...(r.fallbacks ?? []), { model: 'your Groq key', error: last?.message ?? 'failed' }] } : r
      } catch (e) {
        last = e
        // a rejected key won't start working: stop trying it for the rest of the run
        if (i === 0 && this.links.length > 1 && /401|invalid API key|not set/i.test(e.message)) {
          this.links.shift()
          this.onFallback(e)
          this.announced = true
          return this.json(req)
        }
        if (i < this.links.length - 1 && !this.announced) {
          this.announced = true
          this.onFallback(e)
        }
      }
    }
    throw last
  }

  stats() {
    const calls = {}
    for (const l of this.links) for (const [m, c] of Object.entries(l.stats().calls ?? {})) calls[m] = { ok: (calls[m]?.ok ?? 0) + c.ok, failed: (calls[m]?.failed ?? 0) + (c.failed ?? 0) }
    return { calls }
  }
}
