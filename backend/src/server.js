// SentinalZero API. Keeps the Scrapingdog, Groq and GitHub keys on the server; the frontend calls /api/*.
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { makeEmailNotifier } from './email.js'
import { buildSuspects, explainReport, explainVuln, filterItems, parsePackagesAI, planSearch } from './ai.js'
import { alertFromInvestigation, alertsFromSuspects } from './alerts.js'
import { modelSlots } from './parliament/debate.js'
import { createInvestigator } from './parliament/index.js'
import { clearCookie, COOKIE, createAuth, isUserToken, parseCookies, sessionCookie } from './auth.js'
import { openDb } from './db.js'
import { createClerkVerifier, looksLikeJwt } from './clerk.js'
import { analyzeSource } from './evidence.js'
import { DEFAULT_FIX_MODELS, Groq, GroqChain } from './groq.js'
import { CLI_TASKS } from './fixer/prompts.js'
import { parseManifest } from './lockfiles.js'
import { makeNotifier } from './notify.js'
import { HANDLES } from './risk.js'
import { runScan } from './scan.js'
import { HttpError, parseKeys, Scrapingdog } from './scrapingdog.js'
import { createGuard, isLoopback, SECURITY_HEADERS } from './security.js'
import { getSignals } from './signals.js'
import { Store } from './store.js'
import { PKG_NAME, VERSION } from './verify.js'
import { cleanProfile } from './risk.js'
import { createSpaces } from './spaces.js'

const env = process.env
const store = new Store()
const sd = new Scrapingdog({
  apiKeys: parseKeys(env.SCRAPINGDOG_API_KEYS, env.SCRAPINGDOG_API_KEY),
  dailyCreditLimit: Number(env.SCRAPINGDOG_DAILY_CREDIT_LIMIT ?? 100),
  cacheMinutes: Number(env.SCRAPINGDOG_CACHE_MINUTES ?? 30),
})
sd.restoreUsage(store.read('usage.json', {})) // today's budget survives restarts
const groq = new Groq({
  apiKey: env.GROQ_API_KEY,
  model: env.GROQ_MODEL_FAST || env.GROQ_MODEL,
  maxPromptTokens: Number(env.GROQ_MAX_PROMPT_TOKENS ?? 500),
  maxOutputTokens: Number(env.GROQ_MAX_OUTPUT_TOKENS ?? 500),
  tokensPerMinute: env.GROQ_TOKENS_PER_MINUTE ? Number(env.GROQ_TOKENS_PER_MINUTE) : null,
})
// AI for the CLI when a developer has no Groq key of their own: the owner's key, the strongest model
// first (openai/gpt-oss-120b + fallbacks), and only for the CLI's three jobs
const cliChain = new GroqChain({
  apiKey: env.GROQ_API_KEY,
  models: (env.SZ_FIX_MODELS || DEFAULT_FIX_MODELS.join(',')).split(','),
  maxPromptTokens: Number(env.SZ_FIX_PROMPT_TOKENS ?? 3000),
  maxOutputTokens: Number(env.SZ_FIX_OUTPUT_TOKENS ?? 1500),
  primaryWaitMs: Number(env.SZ_FIX_PRIMARY_WAIT_MS ?? 25_000),
  log: {},
})
const ACCOUNT_REFRESH_MIN = Number(env.SCRAPINGDOG_ACCOUNT_REFRESH_MINUTES ?? 30)
const MAX_X_ENRICH = Number(env.SCRAPINGDOG_MAX_X_ENRICH ?? 2)
const SIGNAL_LIMIT = Number(env.SCAN_SIGNAL_LIMIT ?? 200)
const PKG = /^@?[a-z0-9][\w.-]{0,213}(\/[\w.-]+)?$/i
const MAX_BODY = 256 * 1024
const MAX_FILE_BODY = 8 * 1024 * 1024 // lockfiles can be several MB

// Hosting platforms (Render sets RENDER=true) route traffic to 0.0.0.0:$PORT through their own proxy;
// on your own machine we stay on localhost.
const ON_RENDER = Boolean(env.RENDER)
const HOST = env.HOST || (ON_RENDER ? '0.0.0.0' : '127.0.0.1')
const TOKEN = env.SZ_API_TOKEN?.trim() || ''
const guard = createGuard({
  token: TOKEN,
  allowedOrigins: (env.ALLOWED_ORIGINS ?? 'http://localhost:5173,http://127.0.0.1:5173').split(','),
  // behind Render's proxy every request comes from the proxy's address: rate-limit by X-Forwarded-For instead
  trustProxy: env.TRUST_PROXY === '1' || (ON_RENDER && env.TRUST_PROXY !== '0'),
  proxyHops: Math.max(1, Number(env.TRUSTED_PROXY_HOPS ?? 1)),
  limits: { default: { perMinute: Number(env.RATE_LIMIT_PER_MINUTE ?? 120) }, expensive: { perMinute: Number(env.EXPENSIVE_RATE_LIMIT_PER_MINUTE ?? 20) } },
})

// Accounts: Postgres (DATABASE_URL, e.g. Neon) in production, JSON files locally
const db = openDb(store)
const SITE_URL = (env.SZ_SITE_URL || (ON_RENDER ? 'https://sentinal-zero-tawny.vercel.app' : 'http://localhost:5173')).replace(/\/$/, '')
const auth = createAuth({ db, siteUrl: SITE_URL, aiCallsPerDay: Number(env.SZ_USER_AI_CALLS_PER_DAY ?? 200), searchesPerDay: Number(env.SZ_USER_SEARCHES_PER_DAY ?? 100) })
// The owner's account(s): comma-separated ids as /api/auth/me shows them (clerk_user_…). Ids, not emails.
const ADMINS = new Set((env.SZ_ADMIN_USER_IDS ?? '').split(',').map((s) => s.trim()).filter(Boolean))
const isAdmin = (user) => Boolean(user) && ADMINS.has(user.id)
// Old email + password sign-up / login. The website uses Clerk, so these stay off unless asked for.
const PASSWORD_LOGIN = env.SZ_PASSWORD_LOGIN === '1'
const SECURE_COOKIE = ON_RENDER || env.COOKIE_SECURE === '1'
// Website logins made with Clerk (the frontend sends Clerk's session token; we verify it with Clerk's public keys)
const clerk = createClerkVerifier({
  publishableKey: env.CLERK_PUBLISHABLE_KEY || env.VITE_CLERK_PUBLISHABLE_KEY,
  issuer: env.CLERK_ISSUER,
  authorizedParties: [SITE_URL, 'http://localhost:5173', 'http://127.0.0.1:5173', ...(env.ALLOWED_ORIGINS ?? '').split(',')],
})
async function clerkUser(token) {
  if (!clerk) return null // not configured: treat as signed out (account-only routes explain why)
  let c = null
  try {
    c = await clerk.verify(token)
  } catch (e) {
    console.warn(`Clerk: ${e.message}`) // Clerk's keys unreachable: don't break routes that don't need a user
  }
  if (!c) return null
  // only an email that is inside the signed token is believed; one sent by the browser could be anyone's
  const id = `clerk_${c.sub}`
  const placeholder = `${c.sub}@users.clerk`
  let u
  try {
    u = await db.upsertExternalUser({ id, email: c.email ?? placeholder })
  } catch (e) {
    if (!c.email) throw e
    u = await db.upsertExternalUser({ id, email: placeholder }) // that email already belongs to another row
  }
  return { id: u.id, email: u.email, createdAt: u.createdAt }
}
const needUser = (ctx) => {
  if (!ctx.user && ctx.clerkMissing) throw new HttpError(503, 'Account logins are not set up on the server yet (CLERK_PUBLISHABLE_KEY is missing on the backend)')
  if (!ctx.user) throw new HttpError(401, 'Log in first (website: Log in · CLI: sentinalzero login)')
  return ctx.user
}
const notifyWebhook = makeNotifier(env.ALERT_WEBHOOK_URL?.trim())

const notifyEmail = makeEmailNotifier({
  apiKey: env.BREVO_API_KEY,
  senderEmail: env.BREVO_SENDER_EMAIL,
  senderName: env.BREVO_SENDER_NAME || 'SentinalZero',
  recipientEmail: env.ALERT_EMAIL_TO,
})

const notify = async (alerts, appName) => {
  const [webhook, email] = await Promise.all([
    notifyWebhook(alerts, appName),
    notifyEmail(alerts, appName),
  ])

  return {
    sent: webhook.sent || email.sent,
    webhookSent: webhook.sent,
    emailSent: email.sent,
  }
}

notify.configured = notifyWebhook.configured || notifyEmail.configured
notify.kind = notifyWebhook.kind
notify.emailConfigured = notifyEmail.configured

const requireAI = () => {
  if (!groq.configured) throw new HttpError(503, 'GROQ_API_KEY is not set on the server')
}

// The user's stack for the AI routes: [{ name, version, ecosystem }]
function stackFrom(list) {
  return (Array.isArray(list) ? list : [])
    .slice(0, 300)
    .filter((p) => p && PKG_NAME.test(String(p.name)))
    .map((p) => ({
      name: String(p.name),
      version: VERSION.test(String(p.version ?? '')) ? String(p.version) : null,
      ecosystem: p.ecosystem === 'pypi' ? 'pypi' : 'npm',
    }))
}

// Default news feed for the stack -> AI filter -> verified suspects (used by the watcher)
async function newsScan(packages) {
  const stack = stackFrom(packages.filter((p) => p.direct !== false && (p.ecosystem === 'npm' || p.ecosystem === 'pypi')))
  // search each ecosystem the stack really uses, with that ecosystem's package names
  const found = []
  for (const ecosystem of ['npm', 'pypi']) {
    const names = stack.filter((p) => p.ecosystem === ecosystem).slice(0, 8).map((p) => p.name)
    if (names.length) found.push(...(await getSignals(sd, { q: '', packages: names, ecosystem, freshness: 'w', maxXEnrich: 0 })).items.slice(0, 20))
  }
  const list = [...new Map(found.map((it) => [it.id, it])).values()].slice(0, 20)
  const { results } = await filterItems(groq, list)
  return buildSuspects(results, list, stack)
}

// The webhook, alert email and the scheduled (credit-spending) news scan belong to the owner: other
// accounts must not receive on, or spend through, the owner's channels.
const silent = Object.assign(async () => ({ sent: false }), { configured: false, kind: null, emailConfigured: false })
// AI parliament: reviews news-derived threats; code checks decide their status
const investigator = createInvestigator({
  slots: env.GROQ_API_KEY?.trim() && env.SZ_PARLIAMENT !== '0' ? modelSlots(env) : null,
  sd: sd.configured ? sd : null,
  githubToken: env.GITHUB_TOKEN?.trim() || null,
  maxPerScan: Math.max(1, Number(env.SZ_INVESTIGATIONS_PER_SCAN ?? 2)),
  maxRounds: Math.max(1, Number(env.SZ_PARLIAMENT_MAX_ROUNDS ?? 2)),
})
// every model call and page read of an investigation counts against the account's daily budget
const budgetFor = (userId) => ({ charge: () => auth.chargeAI(userId), chargeSearch: () => auth.chargeSearch(userId) })

const spaces = createSpaces({
  store,
  options: (userId, space) => ({
    investigate: (suspects, state) => investigator.submit({ space, suspects, packages: state.packages, profile: state.profile, ...budgetFor(userId) }).done,
    notify: ADMINS.has(userId) ? notify : silent,
    runScan: (pkgs, opts) => runScan(pkgs, { ...opts, signalLimit: SIGNAL_LIMIT }),
    newsScan: ADMINS.has(userId) && sd.configured && groq.configured ? newsScan : null,
    intervalMinutes: Number(env.WATCH_INTERVAL_MINUTES ?? 60),
    newsEvery: Number(env.WATCH_NEWS_EVERY ?? 6),
  }),
})

// credit counts and key labels are the owner's business
const publicMeta = ({ query, newsQuery, freshness, page, cached, errors, configured }) => ({
  query,
  newsQuery,
  freshness,
  page,
  cached,
  configured,
  errors: (errors ?? []).map((e) => String(e).replace(/\s*\(…[^)]*\)/g, '')),
})
const passwordLogin = () => {
  if (!PASSWORD_LOGIN) throw new HttpError(404, 'Email and password login is turned off. Sign in on the website.')
}

/* ---------------- GitHub Advisories (proxied: optional token, and the package list stays server-side) ---------------- */

const ghCache = new Map()
async function githubAdvisories(qs) {
  const q = new URLSearchParams({ per_page: String(Math.min(Number(qs.get('perPage')) || 30, 100)), sort: 'published', direction: 'desc' })
  const page = Math.min(Math.max(Number(qs.get('page')) || 0, 0), 9)
  if (page > 0) q.set('page', String(page + 1))
  const eco = { npm: 'npm', pypi: 'pip', go: 'go', cargo: 'rust', maven: 'maven', actions: 'actions' }[qs.get('ecosystem')]
  if (eco) q.set('ecosystem', eco)
  const affects = qs.get('affects')
  if (affects && /^[@\w][\w.@/:-]{0,213}$/.test(affects)) q.set('affects', affects)
  if (['critical', 'high', 'medium', 'low'].includes(qs.get('severity'))) q.set('severity', qs.get('severity'))
  const url = `https://api.github.com/advisories?${q}`
  const hit = ghCache.get(url)
  // fresh for 10 min (30 without a token, to stay under GitHub's 60 requests/hour)
  if (hit && Date.now() - hit.at < (env.GITHUB_TOKEN ? 10 : 30) * 60_000) return hit.data
  const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'SentinalZero' }
  if (env.GITHUB_TOKEN) headers.Authorization = `Bearer ${env.GITHUB_TOKEN}`
  let res
  try {
    res = await fetch(url, { headers, signal: AbortSignal.timeout(15_000) })
  } catch {
    if (hit) return hit.data // GitHub down: an older copy beats an error
    throw new HttpError(504, 'GitHub unreachable')
  }
  // rate-limited or failing: keep serving the last good copy (up to a day old) instead of an error
  if (!res.ok && hit && Date.now() - hit.at < 24 * 3600_000) return hit.data
  if (!res.ok) throw new HttpError(502, `GitHub responded ${res.status}${res.status === 403 || res.status === 429 ? ' (rate limit — set GITHUB_TOKEN in backend/.env for 5,000 requests/hour)' : ''}`)
  const data = (await res.json()).map((a) => ({
    id: a.ghsa_id,
    cve: a.cve_id,
    title: a.summary,
    severity: a.severity === 'moderate' ? 'medium' : a.severity,
    cvss: a.cvss_severities?.cvss_v3?.score || a.cvss?.score || null,
    malware: a.type === 'malware',
    published: a.published_at,
    url: /^https:\/\/github\.com\//.test(a.html_url ?? '') ? a.html_url : null,
    packages: (a.vulnerabilities ?? []).map((v) => ({ name: v.package?.name, ecosystem: v.package?.ecosystem, range: v.vulnerable_version_range, fixed: v.first_patched_version })),
  }))
  ghCache.set(url, { at: Date.now(), data })
  if (ghCache.size > 200) ghCache.delete(ghCache.keys().next().value)
  return data
}

/* ---------------- routes ---------------- */

// expensive: spends Scrapingdog credits / Groq tokens or fans out to many public APIs -> tighter rate limit
// access: 'user' (default, a signed-in account) · 'admin' (the owner) · 'public' (anyone).
// The website's proxy adds the site token for every visitor, so that token never grants access to data.
// spend: 'ai' | 'search' counts against the account's daily budget.
const get = {
  // GET /api/health — public (Render's health check uses it), so it says only "up", nothing about keys or credits
  '/api/health': { access: 'public', fn: async () => ({ ok: true }) },

  // GET /api/status            (add ?refresh=1 to re-check each key's credits via the Account API) — owner only
  '/api/status': {
    access: 'admin',
    fn: async (qs) => ({
      ok: true,
      scrapingdog: qs.get('refresh') ? await sd.refreshAccounts() : sd.stats(),
      ai: await aiStatus(),
      auth: Boolean(TOKEN),
    }),
  },

  // GET /api/signals?q=chalk&packages=chalk,debug&freshness=m  (+ sq / nq: query overrides from smart search)
  '/api/signals': {
    expensive: true,
    spend: 'search',
    fn: async (qs, ctx) => {
      if (!sd.configured) throw new HttpError(503, 'SCRAPINGDOG_API_KEY is not set on the server')
      const q = (qs.get('q') ?? '').slice(0, 120)
      const packages = (qs.get('packages') ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter((s) => PKG.test(s))
        .slice(0, 8)
      const freshness = qs.get('freshness') ?? 'm'
      const ecosystem = qs.get('ecosystem') === 'pypi' ? 'pypi' : 'npm'
      const fresh = qs.get('fresh') === '1'
      const page = Math.min(Math.max(Number.parseInt(qs.get('page') ?? '0', 10) || 0, 0), 9)
      const overrides = { search: (qs.get('sq') ?? '').slice(0, 160), news: (qs.get('nq') ?? '').slice(0, 100) }
      const out = await getSignals(sd, { q, packages, ecosystem, freshness, maxXEnrich: MAX_X_ENRICH, fresh, page, overrides })
      return isAdmin(ctx.user) ? out : { ...out, meta: publicMeta({ ...out.meta, configured: true }) }
    },
  },

  // GET /api/evidence?url=https://github.com/...
  '/api/evidence': {
    expensive: true,
    spend: 'search',
    fn: async (qs, ctx) => {
      const url = qs.get('url')
      if (!url) throw new HttpError(400, 'Missing url')
      const out = await analyzeSource(sd, url)
      return isAdmin(ctx.user) ? { ...out, ...sd.stats() } : out
    },
  },

  // GET /api/advisories?ecosystem=npm&severity=high&affects=lodash
  // public: the home page shows these to visitors who aren't signed in
  '/api/advisories': { access: 'public', fn: async (qs) => githubAdvisories(qs) },
  '/api/ai/status': async () => aiStatus(),
  '/api/watch': async (_, ctx) => ({ ...spaces.get(ctx.user.id).watcher.status(), handles: HANDLES }),
  // GET /api/auth/me -> the logged-in user, or null
  '/api/auth/me': { access: 'public', fn: async (_, ctx) => ({ user: ctx.user ?? null, storage: db.kind }) },
  // GET /api/auth/device?code=ABCD-EFGH -> what the website's /link page shows before approving a CLI login
  '/api/auth/device': { access: 'user', fn: async (qs) => auth.peekDevice(qs.get('code')) },
  // GET /api/auth/tokens -> the CLI logins of this account
  '/api/auth/tokens': { access: 'user', fn: async (_, ctx) => ({ tokens: await db.tokensOf(needUser(ctx).id) }) },
  // GET /api/fix-reports -> this user's CLI fix reports, newest first, without the body
  '/api/fix-reports': { access: 'user', fn: async (_, ctx) => db.reportsOf(needUser(ctx).id) },
  // GET /api/fix-report?id=… -> one of this user's reports with its Markdown
  '/api/fix-report': {
    access: 'user',
    fn: async (qs, ctx) => {
      const r = await db.report(needUser(ctx).id, String(qs.get('id') ?? ''))
      if (!r) throw new HttpError(404, 'Report not found')
      return r
    },
  },
  // GET /api/cli/models -> the model chain the CLI gets through this backend (logged-in users)
  '/api/cli/models': {
    fn: async () => {
      if (!cliChain.configured) throw new HttpError(503, 'GROQ_API_KEY is not set on the server')
      return { models: await cliChain.chain() }
    },
  },
  // GET /api/investigations?ids=a,b -> this account's parliamentary investigations
  '/api/investigations': async (qs, ctx) => {
    const ids = (qs.get('ids') ?? '').split(',').filter(Boolean)
    const all = investigator.list(spaces.get(ctx.user.id).store)
    return { investigations: all.filter((x) => !ids.length || ids.includes(x.id)).slice(-20).reverse().map(({ fingerprint: _, ...x }) => x) }
  },
  // GET /api/alerts -> newest first + whether the hash chain is intact
  '/api/alerts': async (qs, ctx) => {
    const { alertLog } = spaces.get(ctx.user.id)
    return { alerts: alertLog.list({ limit: Math.min(Number(qs.get('limit')) || 200, 1000) }), integrity: alertLog.verify() }
  },
}

const post = {
  // POST /api/manifest { fileName, text } -> every package in the file (lockfiles include indirect dependencies)
  '/api/manifest': {
    maxBody: MAX_FILE_BODY,
    fn: async (body) => {
      try {
        return parseManifest(String(body.fileName ?? ''), String(body.text ?? ''))
      } catch (e) {
        throw new HttpError(e.status ?? 400, e.message)
      }
    },
  },

  // POST /api/scan { packages, profile } -> full package test
  '/api/scan': {
    expensive: true,
    maxBody: MAX_FILE_BODY,
    fn: async (body, ctx) => {
      const scan = await runScan(body.packages, { profile: body.profile, signalLimit: SIGNAL_LIMIT })
      // adds what was already investigated about these packages; the scan itself is unchanged
      return { ...scan, results: investigator.forResults(spaces.get(ctx.user.id).store, scan.results) }
    },
  },

  // POST /api/cli/complete { task: "fix"|"brief"|"ask", user, maxTokens } -> AI for the CLI.
  // The backend uses its own fixed instructions for the task (the client can't send any), caps the
  // size, and the route is token-protected and on the tighter rate limit. Code arrives already redacted.
  '/api/cli/complete': {
    expensive: true,
    spend: 'ai',
    fn: async (body) => {
      if (!cliChain.configured) throw new HttpError(503, 'GROQ_API_KEY is not set on the server')
      const system = CLI_TASKS[body.task]
      if (!system) throw new HttpError(400, 'Unknown task (expected fix, brief or ask)')
      const user = String(body.user ?? '')
      if (!user.trim() || user.length > 16_000) throw new HttpError(400, 'user text is required (max 16,000 characters)')
      const maxTokens = Math.min(Math.max(Number(body.maxTokens) || 800, 100), 1500)
      const r = await cliChain.json({ system, user, maxTokens })
      return { data: r.data, model: r.model, fallbacks: r.fallbacks }
    },
  },

  /* ----- accounts ----- */
  // POST /api/auth/signup { email, password } -> account + session cookie (website only)
  '/api/auth/signup': {
    access: 'public',
    expensive: true,
    fn: async (body, ctx) => {
      passwordLogin()
      const { user, token } = await auth.signup(body)
      ctx.cookies.push(sessionCookie(token, { secure: SECURE_COOKIE }))
      return { user }
    },
  },
  // POST /api/auth/login { email, password } -> session cookie (website only)
  '/api/auth/login': {
    access: 'public',
    expensive: true,
    fn: async (body, ctx) => {
      passwordLogin()
      const { user, token } = await auth.login(body)
      ctx.cookies.push(sessionCookie(token, { secure: SECURE_COOKIE }))
      return { user }
    },
  },
  // POST /api/auth/logout -> ends this session (website cookie or CLI token)
  '/api/auth/logout': {
    access: 'public',
    fn: async (_, ctx) => {
      await auth.logout(ctx.token)
      ctx.cookies.push(clearCookie({ secure: SECURE_COOKIE }))
      return { ok: true }
    },
  },
  // CLI login (device flow): start -> user approves on the website -> poll returns the CLI's own token
  '/api/auth/device/start': { access: 'public', expensive: true, fn: async (body) => auth.startDevice({ name: body.name }) },
  '/api/auth/device/poll': { access: 'public', fn: async (body) => auth.pollDevice(String(body.deviceCode ?? '')) },
  '/api/auth/device/approve': { access: 'user', fn: async (body, ctx) => auth.approveDevice(body.userCode, needUser(ctx), body.approve !== false) },
  // POST /api/auth/tokens/revoke { id } -> sign a CLI out remotely
  '/api/auth/tokens/revoke': {
    access: 'user',
    fn: async (body, ctx) => {
      await db.removeTokenById(needUser(ctx).id, String(body.id ?? ''))
      return { ok: true }
    },
  },

  // POST /api/fix-reports { project, mode, markdown, summary, meta } -> store a CLI fix report in the user's account
  '/api/fix-reports': {
    access: 'user',
    maxBody: 1024 * 1024,
    fn: async (body, ctx) => {
      const user = needUser(ctx)
      const markdown = String(body.markdown ?? '')
      if (!markdown.trim() || markdown.length > 800_000) throw new HttpError(400, 'markdown is required (max 800 KB)')
      const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0)
      const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : null)
      const sm = body.summary ?? {}
      const m = body.meta ?? {}
      const r = await db.addReport({
        userId: user.id,
        project: String(body.project ?? 'project').slice(0, 120),
        mode: body.mode === 'applied' ? 'applied' : 'dry-run',
        summary: Object.fromEntries(['packages', 'vulnerable', 'vulns', 'critical', 'high', 'malware', 'kev', 'depChanges', 'codeChanges', 'review'].map((k) => [k, num(sm[k])])),
        meta: { branch: str(m.branch, 120), commit: str(m.commit, 40), subdir: str(m.subdir, 200), cliVersion: str(m.cliVersion, 20) },
        markdown,
      })
      return { id: r.id, url: `${SITE_URL}/dashboard/reports?tab=fixes&report=${r.id}` }
    },
  },

  // POST /api/watch { enabled, appName, packages, profile } -> background monitoring settings
  '/api/watch': {
    maxBody: MAX_FILE_BODY,
    fn: async (body, ctx) => {
      const { watcher } = spaces.get(ctx.user.id)
      if (body.enabled) spaces.register(ctx.user.id)
      return { ...watcher.configure(body), handles: HANDLES }
    },
  },
  // POST /api/watch/run -> run the watcher now (for testing, or right after changing packages)
  '/api/watch/run': {
    expensive: true,
    spend: 'search',
    fn: async (_, ctx) => {
      const { watcher } = spaces.get(ctx.user.id)
      // a run that waits for AI reviews can outlast the website proxy (60 s): answer and let it finish
      let timer
      const later = new Promise((resolve) => (timer = setTimeout(resolve, 40_000, { pending: true })))
      const run = watcher.run({ force: true })
      run.catch((e) => console.warn(`Watcher: ${e.message}`))
      const result = await Promise.race([run, later]).finally(() => clearTimeout(timer))
      return { result, ...watcher.status() }
    },
  },

  // ① AI filter (connects News -> Package test). Early warnings are also written to the alert history.
  '/api/ai/filter': {
    expensive: true,
    spend: 'ai',
    fn: async (body, ctx) => {
      requireAI()
      const items = (Array.isArray(body.items) ? body.items : []).filter((it) => it && it.id && it.title).slice(0, 40)
      const stack = stackFrom(body.packages)
      const { results, errors, skipped, model } = await filterItems(groq, items)
      const suspects = await buildSuspects(results, items, stack)
      const space = spaces.get(ctx.user.id)
      const appName = String(body.appName ?? 'your app').slice(0, 80)
      const owner = isAdmin(ctx.user)
      const record = async (alerts) => {
        const logged = alerts.map((a) => a && space.alertLog.add(a)).filter(Boolean).map((e) => e.record)
        const push = logged.filter((r) => r.notify !== false)
        if (push.length && owner) await notify(push, appName)
      }
      // answers at once; each review runs in the background and records its alert when it finishes
      // reviews cost many model calls: only when the user asked for a news scan, not on page loads
      const { investigations } = investigator.submit({
        space,
        suspects: body.investigate === true ? suspects : [],
        packages: stack,
        profile: cleanProfile(body.profile),
        ...budgetFor(ctx.user.id),
        onDone: (inv) => {
          const mine = suspects.filter((s) => s.name === inv.package && s.ecosystem === inv.ecosystem)
          if (inv.state !== 'done') return record(alertsFromSuspects(mine, 'news'))
          const alert = alertFromInvestigation(inv, 'news')
          // an official match was already sent when the scan ran
          if (alert && inv.status === 'verified' && mine.some((s) => s.status === 'confirmed')) alert.notify = false
          return record([alert])
        },
      })
      const byKey = new Map(investigations.map((i) => [`${i.ecosystem}:${i.package}`, i]))
      for (const s of suspects) {
        const inv = byKey.get(`${s.ecosystem}:${s.name}`)
        if (inv && inv.state !== 'not_queued') s.investigation = { id: inv.id, state: inv.state, status: inv.status }
      }
      // official matches don't wait for the debate; neither do suspects that aren't being reviewed
      await record(alertsFromSuspects(suspects.filter((s) => !s.investigation || s.status === 'confirmed'), 'news'))
      return { results, suspects, model, errors, skipped }
    },
  },

  // ② smart input parser
  '/api/ai/parse': {
    expensive: true,
    spend: 'ai',
    fn: async (body) => {
      requireAI()
      return parsePackagesAI(groq, body.text, body.ecosystem === 'pypi' ? 'pypi' : 'npm')
    },
  },

  // ③ smart search
  // ④ AI report analysis: executive summary + action plan from a package test's facts
  '/api/ai/report': {
    expensive: true,
    spend: 'ai',
    fn: async (body) => {
      requireAI()
      return explainReport(groq, body)
    },
  },

  // ⑤ developer brief for one advisory: { id, name, version, ecosystem }
  '/api/ai/vuln': {
    expensive: true,
    spend: 'ai',
    fn: async (body) => {
      requireAI()
      return explainVuln(groq, body)
    },
  },

  '/api/ai/search': {
    expensive: true,
    spend: 'ai',
    fn: async (body) => {
      requireAI()
      return planSearch(groq, body.q, stackFrom(body.packages).map((p) => p.name))
    },
  },
}

async function aiStatus() {
  if (!groq.configured) return { configured: false }
  try {
    return { ...groq.stats(), configured: true, model: await groq.model() } // stats().model is only the fixed GROQ_MODEL
  } catch (e) {
    return { configured: true, error: e.message, ...groq.stats() }
  }
}

function readJson(req, limit) {
  return new Promise((resolve, reject) => {
    // JSON only: browsers can't send a cross-site JSON POST without a CORS preflight, which we never allow
    if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) return reject(new HttpError(415, 'Send JSON (Content-Type: application/json)'))
    let size = 0
    const chunks = []
    req.on('data', (c) => {
      size += c.length
      if (size > limit) {
        reject(new HttpError(413, 'Request too large'))
        req.destroy()
      } else chunks.push(c)
    })
    req.on('end', () => {
      try {
        const v = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
        resolve(v && typeof v === 'object' ? v : {})
      } catch {
        reject(new HttpError(400, 'Invalid JSON'))
      }
    })
    req.on('error', reject)
  })
}

const route = (r) => (typeof r === 'function' ? { fn: r } : r)

const server = createServer(async (req, res) => {
  const { pathname, searchParams } = new URL(req.url, 'http://localhost')
  const send = (status, body, extra = {}) => {
    if (res.headersSent) return
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...SECURITY_HEADERS, ...extra })
    res.end(JSON.stringify(body))
  }
  // No CORS: preflights are refused, so other websites can't call the API from a browser
  if (req.method === 'OPTIONS') return send(403, { error: 'Cross-origin requests are not allowed' })
  const table = req.method === 'GET' ? get : req.method === 'POST' ? post : null
  if (!get[pathname] && !post[pathname]) return send(404, { error: 'Not found' })
  if (!table?.[pathname]) return send(405, { error: 'Method not allowed' })
  const r = route(table[pathname])
  const ctx = { user: null, token: null, cookies: [] }
  try {
    const access = r.access ?? 'user'
    guard(req, pathname, { expensive: Boolean(r.expensive), access })
    // who is calling: the website's session cookie, or a CLI's personal token (Authorization: Bearer szu_…)
    const bearer = String(req.headers.authorization ?? '').replace(/^Bearer\s+/i, '')
    const token = isUserToken(bearer) ? bearer : parseCookies(req.headers.cookie)[COOKIE]
    if (looksLikeJwt(bearer)) {
      ctx.clerkMissing = !clerk
      ctx.user = await clerkUser(bearer)
    }
    else if (token) {
      ctx.token = token
      ctx.user = (await auth.resolve(token))?.user ?? null
    }
    if (access !== 'public') needUser(ctx)
    if (access === 'admin' && !isAdmin(ctx.user)) throw new HttpError(403, 'Only the owner of this server can see this')
    const input = req.method === 'POST' ? await readJson(req, r.maxBody ?? MAX_BODY) : searchParams
    if (r.spend === 'ai') auth.chargeAI(ctx.user.id)
    if (r.spend === 'search') auth.chargeSearch(ctx.user.id)
    const out = await r.fn(input, ctx)
    send(200, out, ctx.cookies.length ? { 'Set-Cookie': ctx.cookies } : {})
  } catch (e) {
    const status = e instanceof HttpError ? e.status : (e.status ?? 500)
    if (status === 500) console.error(e)
    send(status, { error: status === 500 ? 'Internal error' : e.message }, { ...(e.retryAfter ? { 'Retry-After': String(e.retryAfter) } : {}), ...(ctx.cookies.length ? { 'Set-Cookie': ctx.cookies } : {}) })
  }
})

// Fail closed: never expose the API beyond this machine without a token
if (!isLoopback(HOST) && !TOKEN) {
  console.error(
    `Refusing to listen on ${HOST} without SZ_API_TOKEN: anyone on the internet could spend your API credits. ` +
      `Set SZ_API_TOKEN${ON_RENDER ? ' in Render → your service → Environment' : ' in backend/.env'} (generate one with: node -e "console.log(require('crypto').randomBytes(32).toString('hex'))").`,
  )
  process.exit(1)
}

const port = Number(env.PORT ?? 8787)
server.listen(port, HOST, async () => {
  console.log(`SentinalZero API on http://${isLoopback(HOST) ? 'localhost' : HOST}:${port}${TOKEN ? ' (API token required)' : ''}`)

  // Keys in a cloud-synced folder end up on OneDrive/Dropbox/iCloud servers
  if (/onedrive|dropbox|icloud|google drive/i.test(process.cwd())) {
    console.warn('! This project is inside a cloud-synced folder, so backend/.env (your API keys) is uploaded there too. Move the project out of OneDrive, or set the keys as user environment variables instead of .env.')
  }

  try {
    await db.init()
    console.log(`Accounts: ${db.kind === 'postgres' ? 'Postgres (DATABASE_URL)' : 'JSON files in backend/data — set DATABASE_URL for accounts that survive redeploys'}; website ${SITE_URL}`)
    console.log(clerk ? `Clerk logins: on (${clerk.issuer})` : "Clerk logins: OFF — set CLERK_PUBLISHABLE_KEY (same pk_ value as the frontend) for CLI login and per-user reports")
  } catch (e) {
    console.error(`! Accounts database unreachable: ${e.message}`)
  }

  // persist today's Scrapingdog usage every 30 s
  setInterval(() => store.write('usage.json', sd.usageSnapshot()), 30_000).unref()

  const ai = await aiStatus()
  if (!ai.configured) console.warn('AI: GROQ_API_KEY not set — AI filter, smart parser and smart search are off.')
  else if (ai.error) console.warn(`AI: ${ai.error}`)
  else console.log(`AI: Groq, model ${ai.model} (max ${groq.maxPromptTokens} tokens per prompt + ${groq.maxOutputTokens} out, one call at a time)`)

  console.log(`Watchers resumed: ${spaces.startAll()} account(s)`)
  if (!ADMINS.size) console.warn('! SZ_ADMIN_USER_IDS is not set: alert webhook/email, the scheduled news scan and /api/status are off for everyone.')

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
