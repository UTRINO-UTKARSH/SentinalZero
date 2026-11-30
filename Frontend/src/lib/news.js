// Builds the News feed: live Hacker News + GitHub Advisories, plus community signals from
// Scrapingdog via our backend (/api/signals). Falls back to sample data if the backend is down.
import { communitySamples } from '../data/news'
import { githubAdvisories, hackerNews } from './sources'

// Default feed (no search): newest stories for each of these, merged
const DEFAULT_QUERIES = ['npm malware', 'npm compromised', 'pypi malicious', 'supply chain attack', 'zero-day exploit', 'CVE vulnerability']

async function defaultHackerNews() {
  const lists = await Promise.allSettled(DEFAULT_QUERIES.map((q) => hackerNews(q, { recent: true, limit: 8 })))
  const ok = lists.filter((l) => l.status === 'fulfilled').flatMap((l) => l.value)
  if (!ok.length) throw lists.find((l) => l.status === 'rejected')?.reason ?? new Error('no results')
  return [...new Map(ok.map((i) => [i.id, i])).values()]
}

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
  ['Exploit', /exploit|\bpoc\b|proof of concept|in the wild|actively/i],
  ['Vulnerability', /cve-|vulnerab|\brce\b|\bxss\b|injection|bypass|advisory|ssrf|prototype pollution/i],
  ['Release', /\brelease|v\d+\.\d+|launch|now available|announc/i],
]

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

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
    url: /^https?:\/\//i.test(item.url) ? item.url : undefined,
    discussion: /^https?:\/\//i.test(item.discussion ?? '') ? item.discussion : undefined,
    matched,
    credibility: item.contested ? 0.3 : (item.credibility ?? CREDIBILITY[item.source] ?? 0.5),
  }
}

async function apiGet(path) {
  let res
  try {
    res = await fetch(path)
  } catch {
    throw new Error('SentinalZero backend is unreachable')
  }
  const isJson = res.headers.get('content-type')?.includes('application/json')
  const body = isJson ? await res.json().catch(() => ({})) : {}
  // Vite's dev proxy answers 502 (plain text) when nothing is listening on the backend port
  if (!isJson && (res.status === 502 || res.status === 504))
    throw new Error('SentinalZero backend is not running (start it: cd backend && npm run dev)')
  if (!res.ok) throw Object.assign(new Error(body.error ?? `backend responded ${res.status}`), { meta: body.scrapingdog })
  return body
}

function sampleSignals(query) {
  if (!query) return communitySamples
  const words = query.toLowerCase().split(/\s+/)
  return communitySamples.filter((s) => words.every((w) => `${s.title} ${s.snippet}`.toLowerCase().includes(w)))
}

// Scrapingdog (Google Search over GitHub/Reddit/X, Google News, X Post Scraper) through the backend.
// Returns { items, meta, error }; on failure, items are clearly-labelled samples.
export async function communitySignals(query, packages, { fresh = false } = {}) {
  const pypi = packages.filter((p) => p.ecosystem === 'pypi').length
  const qs = new URLSearchParams({
    q: query,
    packages: packages.map((p) => p.name).join(','),
    ecosystem: pypi > packages.length / 2 ? 'pypi' : 'npm', // the stack's main ecosystem
  })
  if (fresh) qs.set('fresh', '1')
  try {
    const { items, meta } = await apiGet(`/api/signals?${qs}`)
    // every Scrapingdog call failed (e.g. budget reached): keep the feed useful with samples
    if (!items.length && meta.errors?.length) throw Object.assign(new Error(meta.errors.join(' · ')), { meta })
    return { items, meta, error: meta.errors?.length ? meta.errors.join(' · ') : null }
  } catch (e) {
    return { items: sampleSignals(query), meta: e.meta ?? null, error: `${e.message} — showing samples`, fallback: true }
  }
}

// Analyst first pass on one source: Scrapingdog Web Scraping API (or X Post Scraper for x.com links).
export function analyzeSource(url) {
  return apiGet(`/api/evidence?url=${encodeURIComponent(url)}`)
}

const looksLikePackage = (q) => /^@?[\w.-]+(\/[\w.-]+)?$/.test(q)

// Returns { items, errors } — one failing source never empties the whole feed.
export async function getNews({ query = '', packages = [], fresh = false }) {
  const q = query.trim()
  const sources = [
    ['Hacker News', () => (q ? hackerNews(q) : defaultHackerNews())],
    [
      'GitHub Advisories',
      async () =>
        (await githubAdvisories(q && looksLikePackage(q) ? { affects: q, perPage: 20 } : { perPage: 20 })).map((a) => ({
          id: a.id,
          source: 'GitHub Advisory',
          title: a.title,
          snippet: a.packages
            .slice(0, 3)
            .map((p) => `${p.name} ${p.range ?? ''}${p.fixed ? ` → fixed in ${p.fixed}` : ' → no fix yet'}`)
            .join(' · '),
          packages: a.packages.map((p) => p.name),
          url: a.url,
          time: a.published,
          severity: a.severity,
          live: true,
          official: true,
        })),
    ],
  ]

  const [community, ...settled] = await Promise.all([
    communitySignals(q, packages, { fresh }),
    ...sources.map(([, fn]) => fn().then(
      (v) => ({ ok: true, v }),
      (e) => ({ ok: false, e }),
    )),
  ])
  const errors = []
  const items = [...community.items]
  if (community.error) errors.push(`Scrapingdog: ${community.error}`)
  settled.forEach((r, i) => {
    if (r.ok) items.push(...r.v)
    else errors.push(`${sources[i][0]}: ${r.e?.message ?? 'failed'}`)
  })
  // undated items (some search results) go last
  const ts = (t) => (t ? new Date(t).getTime() : 0)
  return {
    items: items.map((it) => enrich(it, packages)).sort((a, b) => ts(b.time) - ts(a.time)),
    errors,
    scrapingdog: { ...community.meta, fallback: Boolean(community.fallback) },
  }
}
