// News feed: fetches from every source, then scores each item for accuracy (confidence) and
// ranks it. Items under 50% confidence are kept but shown last.
//
//   fast (browser, ~1 s):   Hacker News + GitHub Advisories
//   slow (backend, ~5-15 s): Scrapingdog — Google Search (GitHub/Reddit/X), Google News, X Post Scraper
import { apiGet } from './backend'
import { githubAdvisories, hackerNews, keywords } from './sources'

export const LOW_CONFIDENCE = 0.5

export const CREDIBILITY = {
  'GitHub Advisory': 0.98,
  GitHub: 0.85,
  Blog: 0.8,
  News: 0.75,
  'Hacker News': 0.65,
  X: 0.55,
  Reddit: 0.45,
}

const TAG_RULES = [
  ['Supply chain', /malware|malicious|hijack|compromis|backdoor|typosquat|worm|phish|supply[- ]chain|clipper|stolen|stealer/i],
  ['Attack', /\battack|breach|\bhack(ed|ers?)?\b|ransomware|\bleak(ed|s)?\b|zero[- ]day|\b0-day/i],
  ['Exploit', /exploit|\bpoc\b|proof of concept|in the wild|actively/i],
  ['Vulnerability', /cve-|vulnerab|\brce\b|\bxss\b|injection|bypass|advisory|ssrf|prototype pollution/i],
  ['Release', /\brelease|v\d+\.\d+|launch|now available|announc/i],
]

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const looksLikePackage = (q) => /^@?[\w.-]+(\/[\w.-]+)?$/.test(q)

/* =========================================================================
   Fetching
   ========================================================================= */

// Scrapingdog via our backend. Returns { items, related, hasMore, meta, error, fallback }.
// sq / nq: better Google / Google News queries from smart search (AI), when available
export async function communitySignals(query, packages, { fresh = false, page = 0, sq, nq } = {}) {
  const pypi = packages.filter((p) => p.ecosystem === 'pypi').length
  const qs = new URLSearchParams({
    q: query,
    packages: packages.slice(0, 8).map((p) => p.name).join(','), // the backend uses at most 8
    ecosystem: pypi > packages.length / 2 ? 'pypi' : 'npm', // the stack's main ecosystem
    page: String(page),
  })
  if (fresh) qs.set('fresh', '1')
  if (sq) qs.set('sq', sq)
  if (nq) qs.set('nq', nq)
  try {
    const { items, related = [], hasMore = false, meta } = await apiGet(`/api/signals?${qs}`)
    // every Scrapingdog call failed (e.g. budget reached): report it; the other sources still show
    if (!items.length && meta.errors?.length) throw Object.assign(new Error(meta.errors.join(' · ')), { meta })
    return { items, related, hasMore, meta, error: meta.errors?.length ? meta.errors.join(' · ') : null }
  } catch (e) {
    return {
      items: [],
      related: [],
      hasMore: false,
      meta: e.meta ?? null,
      error: e.message,
      fallback: true,
    }
  }
}

// Analyst first pass on one source: Scrapingdog Web Scraping API (or X Post Scraper for x.com links).
export function analyzeSource(url) {
  return apiGet(`/api/evidence?url=${encodeURIComponent(url)}`)
}

// Default feed (no search): newest stories for each of these, merged
const DEFAULT_QUERIES = ['npm malware', 'npm compromised', 'pypi malicious', 'supply chain attack', 'zero-day exploit', 'CVE vulnerability']

async function defaultHackerNews(page) {
  const lists = await Promise.allSettled(DEFAULT_QUERIES.map((q) => hackerNews(q, { recent: true, limit: 8, page })))
  const ok = lists.filter((l) => l.status === 'fulfilled').map((l) => l.value)
  if (!ok.length) throw lists.find((l) => l.status === 'rejected')?.reason ?? new Error('no results')
  return { items: [...new Map(ok.flatMap((r) => r.items).map((i) => [i.id, i])).values()], hasMore: ok.some((r) => r.hasMore) }
}

const ADVISORIES_PER_PAGE = 20

// Hacker News + GitHub Advisories, straight from the browser. Returns { items, errors, hasMore }.
// advisoryPackage: the package smart search says the question is about (for GitHub's `affects` filter).
export async function fastSources({ query = '', page = 0, advisoryPackage }) {
  const q = query.trim()
  const single = advisoryPackage ?? (q && looksLikePackage(q) ? q : null) // a package name -> advisories for it
  const sources = [
    ['Hacker News', () => (q ? hackerNews(q, { page }) : defaultHackerNews(page))],
  ]
  // GitHub has no keyword search for advisories: use it for the default feed and for package names.
  // Its API pages with cursors and ignores `page`, so it only contributes to the first page.
  if ((!q || single) && page === 0) {
    sources.push([
      'GitHub Advisories',
      async () => {
        const list = await githubAdvisories(single ? { affects: single, perPage: ADVISORIES_PER_PAGE, page } : { perPage: ADVISORIES_PER_PAGE, page })
        return {
          hasMore: list.length === ADVISORIES_PER_PAGE,
          items: list.map((a) => ({
            id: a.id,
            source: 'GitHub Advisory',
            title: a.title,
            snippet: [a.cve, ...a.packages.slice(0, 3).map((p) => `${p.name} ${p.range ?? ''}${p.fixed ? ` → fixed in ${p.fixed}` : ' → no fix yet'}`)]
              .filter(Boolean)
              .join(' · '),
            packages: a.packages.map((p) => p.name),
            url: a.url,
            time: a.published,
            severity: a.severity,
            live: true,
            official: true,
          })),
        }
      },
    ])
  }
  const settled = await Promise.allSettled(sources.map(([, fn]) => fn()))
  const items = []
  const errors = []
  let hasMore = false
  settled.forEach((r, i) => {
    if (r.status === 'fulfilled') {
      items.push(...r.value.items)
      hasMore ||= r.value.hasMore
    } else errors.push(`${sources[i][0]}: ${r.reason?.message ?? 'failed'}`)
  })
  return { items, errors, hasMore }
}

/* =========================================================================
   Accuracy: enrich, de-duplicate, score, rank
   ========================================================================= */

const IDS = /\b(CVE-\d{4}-\d{4,7}|GHSA(?:-[23456789cfghjmpqrvwx]{4}){3}|MAL-\d{4}-\d+)\b/gi
// Pages that mention a package but carry no news: repo stats, marketplace listings, profiles, docs
const GENERIC = [
  /\b(insights|marketplace|pricing|sign in|log in|documentation|docs home|homepage|followers)\b/i,
  /^[^:]{1,60} on X$/i, // an X profile, not a post
  /\(@\w+\) \/ X$/i,
  /^(npm|pypi)[: ]+\S+$/i, // a bare package page
]
const isGeneric = (title) => GENERIC.some((re) => re.test(title))

const normTitle = (t) => t.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 70)

function enrich(item, packages) {
  const text = `${item.title} ${item.snippet ?? ''} ${(item.packages ?? []).join(' ')}`
  const matched = packages
    .filter((p) => p.name.length >= 3 && new RegExp(`(^|[^\\w@/-])${escape(p.name)}([^\\w-]|$)`, 'i').test(text))
    .map((p) => p.name)
  const tags = TAG_RULES.filter(([, re]) => re.test(text)).map(([t]) => t)
  return {
    ...item,
    // "Release" only when it isn't really a security story
    tags: tags.length > 1 ? tags.filter((t) => t !== 'Release') : tags,
    // links come from third parties: only allow http(s), never javascript: or data: URLs
    url: /^https?:\/\//i.test(item.url ?? '') ? item.url : undefined,
    discussion: /^https?:\/\//i.test(item.discussion ?? '') ? item.discussion : undefined,
    ids: [...new Set((text.match(IDS) ?? []).map((s) => s.toUpperCase()))],
    matched,
    credibility: item.contested ? 0.3 : (item.credibility ?? CREDIBILITY[item.source] ?? 0.5),
  }
}

// The same story from several sources -> one item, keeping the most credible copy.
function dedupe(items) {
  const byTitle = new Map()
  for (const it of items) {
    const k = normTitle(it.title)
    const prev = byTitle.get(k)
    if (!prev) byTitle.set(k, { ...it, alsoOn: [] })
    else {
      const [keep, drop] = it.credibility > prev.credibility ? [{ ...it, alsoOn: prev.alsoOn }, prev] : [prev, it]
      keep.alsoOn = [...new Set([...keep.alsoOn, drop.source])].filter((s) => s !== keep.source)
      byTitle.set(k, keep)
    }
  }
  return [...byTitle.values()]
}

const pct = (x) => `${Math.round(x * 100)}%`

function ageLabel(days) {
  if (days == null) return 'date unknown'
  if (days < 1) return 'today'
  if (days < 30) return `${Math.round(days)}d old`
  if (days < 365) return `${Math.round(days / 30)}mo old`
  return `${(days / 365).toFixed(1)}y old`
}

// confidence = 35% source trust + 35% relevance + 15% recency + 15% evidence, then adjustments
function score(it, ctx) {
  const title = it.title.toLowerCase()
  const text = `${title} ${(it.snippet ?? '').toLowerCase()} ${(it.packages ?? []).join(' ').toLowerCase()}`
  const reasons = []
  const security = it.official || it.tags.some((t) => t !== 'Release')

  // 1. relevance
  let relevance
  if (ctx.terms.length) {
    const hits = ctx.terms.map((t) => (title.includes(t) ? 1 : text.includes(t) ? 0.7 : 0))
    relevance = hits.reduce((a, b) => a + b, 0) / hits.length
    reasons.push(`matches ${hits.filter(Boolean).length}/${hits.length} search terms`)
    if (ctx.pkgTerm && !text.includes(ctx.pkgTerm)) {
      relevance = Math.min(relevance, 0.15)
      reasons.push(`doesn't mention ${ctx.pkgTerm}`)
    }
  } else if (it.matched.length) {
    relevance = 1
    reasons.push(`mentions ${it.matched.join(', ')} from your stack`)
  } else {
    relevance = security ? 0.6 : 0.15
  }
  if (!security) {
    relevance *= 0.7
    reasons.push('not a security story')
  }

  // 2. recency
  const days = it.time ? (Date.now() - new Date(it.time).getTime()) / 864e5 : null
  const recency = days == null ? 0.4 : days < 7 ? 1 : days < 30 ? 0.8 : days < 180 ? 0.55 : days < 365 ? 0.4 : 0.2
  reasons.push(ageLabel(days))

  // 3. evidence
  const evidence = it.official ? 1 : it.ids.length ? 0.8 : 0.4
  if (it.official) reasons.push('official advisory')
  else if (it.ids.length) reasons.push(`cites ${it.ids[0]}`)

  let s = 0.35 * it.credibility + 0.35 * relevance + 0.15 * recency + 0.15 * evidence
  reasons.unshift(`${it.source} trust ${pct(it.credibility)}`)

  // 4. adjustments. Corroboration = another source cites the same advisory ID, or carries the same story.
  // (Merely naming the same package is not confirmation.)
  const others = new Set(it.ids.flatMap((k) => [...(ctx.seen.get(k) ?? [])]))
  others.delete(it.source)
  for (const s2 of it.alsoOn ?? []) others.add(s2)
  if (others.size) {
    s += 0.08
    reasons.push(`also reported by ${[...others].join(', ')}`)
  }
  if (isGeneric(it.title)) {
    s -= 0.2
    reasons.push('profile / listing page, not news')
  }
  if (!it.snippet) s -= 0.05
  if (it.contested) {
    s = Math.min(s, 0.3)
    reasons.push('contested by stronger sources')
  }
  // 5. AI filter verdict (when Groq is configured)
  const ai = ctx.ai?.get(it.id)
  if (ai) {
    if (ai.is_threat && ai.confidence >= 0.6) {
      s += 0.12
      reasons.push(`AI: ${AI_TYPE[ai.type] ?? 'security threat'} (${pct(ai.confidence)} sure)`)
    } else if (!ai.is_threat && ai.confidence >= 0.7) {
      s -= 0.2
      reasons.push('AI: not a real threat')
    }
  }
  return { confidence: Math.max(0, Math.min(1, s)), reasons }
}

export const AI_TYPE = {
  compromised_release: 'compromised release',
  malicious_package: 'malicious package',
  vulnerability: 'vulnerability',
  exploit: 'exploit',
  typosquat: 'typosquat',
  other: 'security issue',
}

// Returns { confident, low } — both scored; `low` holds everything under 50%.
// ai: Map(item id -> AI filter verdict), optional.
export function rankNews(rawItems, { query = '', packages = [], sort = 'relevance', ai = null } = {}) {
  const q = query.trim().toLowerCase()
  const stackNames = new Map(packages.map((p) => [p.name.toLowerCase(), p.name]))
  const items = dedupe(
    rawItems.map((raw) => {
      const it = enrich(raw, packages)
      const verdict = ai?.get(it.id)
      if (!verdict) return it
      // packages the AI found in the text that are in your stack also count as "in your stack"
      const extra = verdict.packages.map((p) => stackNames.get(p.name.toLowerCase())).filter(Boolean)
      return { ...it, ai: verdict, matched: [...new Set([...it.matched, ...extra])] }
    }),
  )

  // which sources cite each advisory ID (for corroboration)
  const seen = new Map()
  for (const it of items)
    for (const k of it.ids) {
      if (!seen.has(k)) seen.set(k, new Set())
      seen.get(k).add(it.source)
    }

  const ctx = {
    terms: q ? keywords(q).filter((t) => t.length > 1) : [],
    pkgTerm: q && looksLikePackage(q) ? q : null,
    seen,
    ai,
  }
  const scored = items.map((it) => ({ ...it, ...score(it, ctx) }))
  const ts = (t) => (t ? new Date(t).getTime() : 0)
  const order = sort === 'newest' ? (a, b) => ts(b.time) - ts(a.time) : (a, b) => b.confidence - a.confidence || ts(b.time) - ts(a.time)

  return {
    confident: scored.filter((i) => i.confidence >= LOW_CONFIDENCE).sort(order),
    low: scored.filter((i) => i.confidence < LOW_CONFIDENCE).sort((a, b) => b.confidence - a.confidence),
  }
}

/* =========================================================================
   Related searches (shown at the end of the list, like Google)
   ========================================================================= */

export function relatedSearches(query, packages, fromGoogle = []) {
  const q = query.trim()
  let ours
  if (!q) {
    ours = [...packages.slice(0, 4).map((p) => `${p.name} vulnerability`), 'npm malware', 'supply chain attack', 'npm compromised', 'CVE exploit']
  } else if (looksLikePackage(q)) {
    ours = [`${q} CVE`, `${q} malware`, `${q} compromised`, `${q} vulnerability fix`, `${q} security advisory`, `${q} supply chain attack`]
  } else {
    const kw = keywords(q).join(' ')
    ours = [`${kw} npm`, `${kw} pypi`, `${kw} CVE`, `${kw} exploit`, ...packages.slice(0, 2).map((p) => `${p.name} ${kw}`)]
  }
  const seen = new Set([q.toLowerCase()])
  return [...fromGoogle, ...ours].filter((s) => {
    const k = s.toLowerCase().trim()
    if (!k || seen.has(k)) return false
    seen.add(k)
    return true
  }).slice(0, 8)
}
