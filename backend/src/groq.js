// Groq client (OpenAI-compatible chat API) for SentinalZero's AI features.
//   - key stays server-side (GROQ_API_KEY in backend/.env)
//   - JSON-only responses; anything that doesn't parse is rejected
//   - picks a fast model automatically if GROQ_MODEL isn't set
//   - caches identical prompts
//   - stays under Groq's rate limits: every prompt is capped (~500 tokens in, ~500 out), calls go
//     one at a time, and a 60-second token budget (learned from Groq's rate-limit headers) is
//     respected before sending — so we wait a little instead of getting 429s
// Docs: https://console.groq.com/docs/rate-limits
import { createHash } from 'node:crypto'
import { HttpError } from './scrapingdog.js'

const BASE = 'https://api.groq.com/openai/v1'

// Preferred models, first one available on the account is used. Non-reasoning models first:
// reasoning models spend hidden tokens that would eat the small per-prompt budget.
const PREFERRED = [/llama-3\.1-8b-instant/i, /llama.*\b8b\b/i, /gpt-oss-20b/i, /llama-3\.3-70b/i, /qwen.*32b/i, /gpt-oss-120b/i, /llama/i, /qwen/i, /gemma/i, /mixtral/i]
const NOT_CHAT = /whisper|tts|guard|playai|orpheus|distil|compound|embed|vision-preview/i

// ~3.5 characters per token for English/JSON; rounded up so we never under-count
export const estimateTokens = (s) => Math.ceil(String(s ?? '').length / 3.5)

// Groq reset headers look like "7.66s", "2m59.56s" or "120ms"
export function parseDuration(v) {
  if (v == null || v === '') return null
  const s = String(v)
  if (/^\d+(\.\d+)?$/.test(s)) return Number(s) * 1000 // retry-after: plain seconds
  let ms = 0
  let matched = false
  for (const [, n, unit] of s.matchAll(/(\d+(?:\.\d+)?)(ms|h|m|s)/g)) {
    matched = true
    ms += Number(n) * { ms: 1, s: 1000, m: 60_000, h: 3_600_000 }[unit]
  }
  return matched ? ms : null
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export class Groq {
  constructor({
    apiKey,
    model,
    fetchImpl = fetch,
    cacheMinutes = 24 * 60,
    maxPromptTokens = 500, // system + user, per call
    maxOutputTokens = 500, // completion cap, per call
    tokensPerMinute = null, // null = learn from Groq's headers (starts at a safe 5000)
    requestsPerMinute = 25,
    maxWaitMs = 20_000, // longest we wait for the budget before giving up with "busy"
    log = console,
  } = {}) {
    this.apiKey = apiKey?.trim() || null
    this.fixedModel = model?.trim() || null
    this.fetch = fetchImpl
    this.ttl = cacheMinutes * 60_000
    this.maxPromptTokens = maxPromptTokens
    this.maxOutputTokens = maxOutputTokens
    this.tpmFixed = Number(tokensPerMinute) > 0 ? Number(tokensPerMinute) : null
    this.tpm = this.tpmFixed ?? 5000
    this.rpm = requestsPerMinute
    this.maxWaitMs = maxWaitMs
    this.log = log
    this.cache = new Map() // prompt hash -> { at, promise }
    this.modelPromise = null
    this.window = [] // { at, tokens } for calls in the last 60 s
    this.blockedUntil = 0 // set from 429s / exhausted-budget headers
    this.queue = Promise.resolve() // one call at a time
    this.calls = 0
    this.failures = 0
    this.tokensUsed = 0
  }

  get configured() {
    return Boolean(this.apiKey)
  }

  #headers() {
    return { Authorization: `Bearer ${this.apiKey}`, 'Content-Type': 'application/json' }
  }

  // GROQ_MODEL if set, otherwise the first preferred chat model the account can use.
  model() {
    if (!this.configured) return Promise.reject(new HttpError(503, 'GROQ_API_KEY is not set on the server'))
    if (this.fixedModel) return Promise.resolve(this.fixedModel)
    this.modelPromise ??= (async () => {
      const res = await this.fetch(`${BASE}/models`, { headers: this.#headers(), signal: AbortSignal.timeout(15_000) })
      if (!res.ok) throw new HttpError(502, `Groq models list failed: ${res.status}${res.status === 401 ? ' invalid API key' : ''}`)
      const ids = ((await res.json()).data ?? []).filter((m) => m.active !== false && !NOT_CHAT.test(m.id)).map((m) => m.id)
      for (const re of PREFERRED) {
        const hit = ids.find((id) => re.test(id))
        if (hit) return hit
      }
      if (ids[0]) return ids[0]
      throw new HttpError(502, 'No chat model available on this Groq account')
    })().catch((e) => {
      this.modelPromise = null // retry on the next call
      throw e
    })
    return this.modelPromise
  }

  // How many characters of user text fit in one prompt next to this system prompt
  userBudgetChars(system) {
    return Math.max(0, Math.floor((this.maxPromptTokens - estimateTokens(system)) * 3.5))
  }

  // Ask for a JSON object. Returns { data, cached, model }.
  // The user text is cut to fit the per-prompt budget; callers should batch/chunk to avoid that.
  // history: earlier turns of this conversation, sent after `user`
  async json({ system, user, history = [], maxTokens = this.maxOutputTokens }) {
    const model = await this.model()
    const budget = this.userBudgetChars(system)
    const text = String(user).length > budget ? String(user).slice(0, budget) : String(user)
    const out = Math.min(maxTokens, this.maxOutputTokens)
    const key = createHash('sha256').update(`${model}\n${out}\n${system}\n${text}${history.length ? JSON.stringify(history) : ''}`).digest('hex')
    const hit = this.cache.get(key)
    if (hit && Date.now() - hit.at < this.ttl) return { data: await hit.promise, cached: true, model }

    const run = this.queue.then(() => this.#complete(model, system, text, out, { history }))
    this.queue = run.catch(() => {}) // keep the queue going after a failure
    this.cache.set(key, { at: Date.now(), promise: run })
    try {
      return { data: await run, cached: false, model }
    } catch (e) {
      this.cache.delete(key)
      this.failures++
      throw e
    }
  }

  // Wait until the call fits in the last-60-seconds budget (or fail fast if that's too long)
  async #reserve(cost) {
    const deadline = Date.now() + this.maxWaitMs
    for (;;) {
      const now = Date.now()
      this.window = this.window.filter((w) => now - w.at < 60_000)
      const used = this.window.reduce((n, w) => n + w.tokens, 0)
      let wait = Math.max(0, this.blockedUntil - now)
      if (!wait && (used + cost > this.tpm || this.window.length >= this.rpm) && this.window.length) {
        wait = 60_000 - (now - this.window[0].at) + 50 // until the oldest call leaves the window
      }
      if (!wait) {
        const slot = { at: now, tokens: cost }
        this.window.push(slot)
        return slot
      }
      if (now + wait > deadline) {
        throw new HttpError(429, `AI is busy (Groq rate limit) — try again in ${Math.ceil(wait / 1000)}s`)
      }
      await sleep(wait)
    }
  }

  // Learn the real limits from Groq's response headers
  #learn(headers) {
    const limit = Number(headers.get('x-ratelimit-limit-tokens'))
    if (!this.tpmFixed && limit > 0) this.tpm = Math.floor(limit * 0.85) // keep a safety margin
    const remaining = Number(headers.get('x-ratelimit-remaining-tokens'))
    const reset = parseDuration(headers.get('x-ratelimit-reset-tokens'))
    if (headers.get('x-ratelimit-remaining-tokens') != null && remaining < this.maxPromptTokens + this.maxOutputTokens && reset) {
      this.blockedUntil = Math.max(this.blockedUntil, Date.now() + reset)
    }
  }

  async #complete(model, system, user, maxTokens, { jsonMode = true, retried = false, history = [] } = {}) {
    const body = {
      model,
      temperature: 0,
      max_tokens: maxTokens,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
        ...history,
      ],
    }
    if (jsonMode) body.response_format = { type: 'json_object' }
    if (/gpt-oss/i.test(model)) body.reasoning_effort = 'low' // fewer hidden tokens
    if (/qwen3/i.test(model)) body.reasoning_format = 'hidden'

    const slot = await this.#reserve(estimateTokens(system) + estimateTokens(user) + (history.length ? estimateTokens(JSON.stringify(history)) : 0) + maxTokens)
    let res
    try {
      this.calls++
      res = await this.fetch(`${BASE}/chat/completions`, { method: 'POST', headers: this.#headers(), body: JSON.stringify(body), signal: AbortSignal.timeout(45_000) })
    } catch (e) {
      throw new HttpError(504, `Groq unreachable (${e.name === 'TimeoutError' ? 'timed out' : 'network error'})`)
    }
    this.#learn(res.headers)

    if (res.status === 429) {
      const wait = parseDuration(res.headers.get('retry-after')) ?? parseDuration(res.headers.get('x-ratelimit-reset-tokens')) ?? 5000
      this.blockedUntil = Math.max(this.blockedUntil, Date.now() + wait)
      if (!retried && wait <= this.maxWaitMs) return this.#complete(model, system, user, maxTokens, { jsonMode, retried: true, history })
      throw new HttpError(429, `AI is busy (Groq rate limit) — try again in ${Math.ceil(wait / 1000)}s`)
    }
    if (res.status === 400 && jsonMode) {
      // some models don't support JSON mode: retry asking for JSON in the prompt only
      const text = await res.text()
      if (/response_format|json/i.test(text)) return this.#complete(model, system, user, maxTokens, { jsonMode: false, retried, history })
      throw new HttpError(502, `Groq rejected the request (400)`)
    }
    if (!res.ok) throw new HttpError(502, `Groq failed: ${res.status}${res.status === 401 ? ' invalid API key' : ''}`)

    const json = await res.json()
    const usedTokens = Number(json.usage?.total_tokens)
    if (usedTokens > 0) {
      slot.tokens = usedTokens // replace the estimate with what Groq actually counted
      this.tokensUsed += usedTokens
    }
    const content = json.choices?.[0]?.message?.content ?? ''
    return parseJsonObject(content)
  }

  stats() {
    return {
      configured: this.configured,
      model: this.fixedModel,
      calls: this.calls,
      failures: this.failures,
      tokensUsed: this.tokensUsed,
      limits: { promptTokens: this.maxPromptTokens, outputTokens: this.maxOutputTokens, tokensPerMinute: this.tpm },
    }
  }
}

// Accepts raw JSON, or JSON wrapped in ```fences``` / surrounding text. Throws if there is no object.
export function parseJsonObject(text) {
  const cleaned = String(text).replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, '')
  try {
    const v = JSON.parse(cleaned)
    if (v && typeof v === 'object' && !Array.isArray(v)) return v
  } catch {
    /* fall through */
  }
  const start = cleaned.indexOf('{')
  const end = cleaned.lastIndexOf('}')
  if (start !== -1 && end > start) {
    try {
      const v = JSON.parse(cleaned.slice(start, end + 1))
      if (v && typeof v === 'object' && !Array.isArray(v)) return v
    } catch {
      /* fall through */
    }
  }
  throw new HttpError(502, 'The AI returned something that is not valid JSON')
}

/* =========================================================================
   Model chain: a primary model plus fallbacks. Each model has its own rate-limit budget on Groq,
   so when one is busy, failing, retired or too small for the prompt, the next one answers.
   ========================================================================= */

export const DEFAULT_FIX_MODELS = ['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'qwen/qwen3.8-27b', 'openai/gpt-oss-safeguard-20b', 'allam-2-7b']

export class GroqChain {
  // primaryWaitMs: how long to wait for the primary model's per-minute budget before falling back
  // (it's the best model, so it's worth a short wait); fallbacks are only waited on briefly
  constructor({ apiKey, models = DEFAULT_FIX_MODELS, fetchImpl = fetch, maxPromptTokens = 3000, maxOutputTokens = 1500, maxWaitMs = 4000, primaryWaitMs = 25_000, log = console } = {}) {
    this.apiKey = apiKey?.trim() || null
    this.fetch = fetchImpl
    this.log = log
    this.wanted = models.map((m) => m.trim()).filter(Boolean)
    this.opts = { maxPromptTokens, maxOutputTokens, maxWaitMs }
    this.primaryWaitMs = primaryWaitMs
    this.clients = new Map() // model -> Groq
    this.available = null // model -> context window (from the account's model list)
    this.used = [] // { model, ok, error } per call, for the report
  }

  get configured() {
    return Boolean(this.apiKey)
  }

  get maxPromptTokens() {
    return this.opts.maxPromptTokens
  }

  userBudgetChars(system) {
    return Math.max(0, Math.floor((this.opts.maxPromptTokens - estimateTokens(system)) * 3.5))
  }

  async #models() {
    if (this.available) return this.available
    try {
      const res = await this.fetch(`${BASE}/models`, { headers: { Authorization: `Bearer ${this.apiKey}` }, signal: AbortSignal.timeout(15_000) })
      if (res.status === 401) throw new HttpError(502, 'Groq rejected the API key (401)')
      const list = res.ok ? ((await res.json()).data ?? []) : []
      this.available = new Map(list.filter((m) => m.active !== false).map((m) => [m.id, m.context_window ?? 8192]))
    } catch (e) {
      if (e instanceof HttpError) throw e
      this.available = new Map() // list unavailable: try the configured models anyway
    }
    return this.available
  }

  #client(model) {
    const wait = model === this.wanted[0] ? this.primaryWaitMs : this.opts.maxWaitMs
    if (!this.clients.has(model)) this.clients.set(model, new Groq({ apiKey: this.apiKey, model, fetchImpl: this.fetch, ...this.opts, maxWaitMs: wait, log: this.log }))
    return this.clients.get(model)
  }

  // The order actually tried: configured models the account has (all configured ones if the list is unknown)
  async chain() {
    const av = await this.#models()
    return av.size ? this.wanted.filter((m) => av.has(m)) : this.wanted
  }

  // Like Groq.json, but falls through the chain. Returns { data, model, cached, fallbacks: [{ model, error }] }.
  async json({ system, user, history = [], maxTokens = this.opts.maxOutputTokens }) {
    if (!this.configured) throw new HttpError(503, 'GROQ_API_KEY is not set')
    const av = await this.#models()
    const order = await this.chain()
    if (!order.length) throw new HttpError(502, `None of the configured models (${this.wanted.join(', ')}) is available on this Groq account`)
    const need = estimateTokens(system) + estimateTokens(user) + (history.length ? estimateTokens(JSON.stringify(history)) : 0) + maxTokens
    const fallbacks = []
    for (const model of order) {
      const ctx = av.get(model)
      if (ctx && need > ctx * 0.9) {
        fallbacks.push({ model, error: `prompt too large for its ${ctx}-token context` })
        continue
      }
      try {
        const r = await this.#client(model).json({ system, user, history, maxTokens })
        this.used.push({ model, ok: true })
        return { ...r, fallbacks }
      } catch (e) {
        fallbacks.push({ model, error: e.message })
        this.used.push({ model, ok: false, error: e.message })
        // a bad key won't work on any model
        if (/401|invalid API key/i.test(e.message)) throw e
      }
    }
    const busy = fallbacks.some((f) => /rate limit|busy/i.test(f.error))
    throw new HttpError(busy ? 429 : 502, `All models failed: ${fallbacks.map((f) => `${f.model}: ${f.error}`).join(' · ')}`)
  }

  stats() {
    const by = {}
    for (const u of this.used) {
      by[u.model] ??= { ok: 0, failed: 0 }
      by[u.model][u.ok ? 'ok' : 'failed']++
    }
    return { models: this.wanted, calls: by, tokensUsed: [...this.clients.values()].reduce((n, c) => n + c.tokensUsed, 0) }
  }
}
