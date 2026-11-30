// Live data sources that can be called straight from the browser (public, CORS-enabled, no key):
//   - OSV.dev            official open-source vulnerability + malware database
//   - GitHub Advisories  reviewed security advisories (60 requests/hour without a token)
//   - Hacker News        community discussion (Algolia search API)
//   - npm / PyPI         latest published versions
//
// Scrapingdog (GitHub issues, X, Reddit, blogs) needs an API key, which must never ship in
// frontend code. It belongs behind a backend endpoint; see getCommunitySignals() in news.js.

const cache = new Map()

async function getJSON(url, init, ttlMs = 5 * 60_000) {
  const key = url + (init?.body ?? '')
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < ttlMs) return hit.data
  const res = await fetch(url, init)
  if (!res.ok) throw new Error(`${new URL(url).host} responded ${res.status}`)
  const data = await res.json()
  cache.set(key, { at: Date.now(), data })
  return data
}

/* ---------------- OSV ---------------- */

const OSV_ECOSYSTEM = { npm: 'npm', pypi: 'PyPI' }

// Returns, for each package, the list of OSV ids affecting that exact version.
export async function osvQueryBatch(pkgs) {
  const body = JSON.stringify({
    queries: pkgs.map((p) => ({ package: { name: p.name, ecosystem: OSV_ECOSYSTEM[p.ecosystem] }, version: p.version })),
  })
  const data = await getJSON('https://api.osv.dev/v1/querybatch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
  })
  return data.results.map((r) => (r.vulns ?? []).map((v) => v.id))
}

export function osvVuln(id) {
  return getJSON(`https://api.osv.dev/v1/vulns/${encodeURIComponent(id)}`, undefined, 60 * 60_000)
}

const SEV = { CRITICAL: 'critical', HIGH: 'high', MODERATE: 'medium', MEDIUM: 'medium', LOW: 'low' }

// Flatten an OSV record into what the UI needs, for one specific package.
export function normalizeOsv(v, pkgName) {
  const malicious = v.id.startsWith('MAL-')
  const affected = v.affected?.find((a) => a.package?.name === pkgName) ?? v.affected?.[0]
  // GIT ranges hold commit hashes, not installable versions
  const fixed =
    affected?.ranges
      ?.filter((r) => r.type !== 'GIT')
      .flatMap((r) => r.events)
      .find((e) => e.fixed)?.fixed ?? null
  return {
    id: v.id,
    aliases: v.aliases ?? [],
    title: v.summary || v.details?.split('\n')[0]?.slice(0, 140) || v.id,
    details: (v.details ?? '').split('\n---')[0].trim(),
    severity: malicious ? 'critical' : (SEV[v.database_specific?.severity] ?? 'unknown'),
    malicious,
    fixed,
    published: v.published ?? v.modified,
    url: `https://osv.dev/vulnerability/${v.id}`,
    references: (v.references ?? []).slice(0, 5).map((r) => r.url),
  }
}

/* ---------------- Registries ---------------- */

export async function latestVersion(pkg) {
  if (pkg.ecosystem === 'pypi') {
    const d = await getJSON(`https://pypi.org/pypi/${encodeURIComponent(pkg.name)}/json`, undefined, 60 * 60_000)
    return d.info.version
  }
  const d = await getJSON(`https://registry.npmjs.org/${pkg.name.replace('/', '%2F')}/latest`, undefined, 60 * 60_000)
  return d.version
}

/* ---------------- GitHub Advisories ---------------- */

const GH_ECOSYSTEM = { npm: 'npm', pypi: 'pip' }

export async function githubAdvisories({ ecosystem, affects, severity, perPage = 30, page = 0 } = {}) {
  const q = new URLSearchParams({ per_page: String(perPage), sort: 'published', direction: 'desc' })
  if (page > 0) q.set('page', String(page + 1)) // GitHub pages are 1-based
  if (ecosystem) q.set('ecosystem', GH_ECOSYSTEM[ecosystem] ?? ecosystem)
  if (affects) q.set('affects', affects)
  if (severity) q.set('severity', severity)
  const list = await getJSON(`https://api.github.com/advisories?${q}`, { headers: { Accept: 'application/vnd.github+json' } }, 10 * 60_000)
  return list.map((a) => ({
    id: a.ghsa_id,
    cve: a.cve_id,
    title: a.summary,
    severity: a.severity === 'moderate' ? 'medium' : a.severity,
    cvss: a.cvss_severities?.cvss_v3?.score || a.cvss?.score || null,
    malware: a.type === 'malware',
    published: a.published_at,
    url: a.html_url,
    packages: (a.vulnerabilities ?? []).map((v) => ({
      name: v.package?.name,
      ecosystem: v.package?.ecosystem,
      range: v.vulnerable_version_range,
      fixed: v.first_patched_version,
    })),
  }))
}

/* ---------------- Hacker News ---------------- */

const STOPWORDS = new Set(
  'a an and are as at be by can do does for from has have how i in is it its me my of on or should so that the this to was what when where which who why will with you your 2024 2025 2026 2027 safe use using latest new news'.split(' '),
)

// Questions like "is lodash safe to use in 2026" -> "lodash"
export function keywords(query) {
  const words = query.toLowerCase().split(/[^\w@./-]+/).filter(Boolean)
  const kept = words.filter((w) => !STOPWORDS.has(w))
  return kept.length ? kept : words
}

// recent=true: newest first (skipping stories with no traction). Otherwise most relevant first.
// Short queries must match every word; longer ones match any keyword (ranked by how many match).
// Returns { items, hasMore }.
export async function hackerNews(query, { recent = false, limit = 25, page = 0 } = {}) {
  const words = keywords(query)
  const q = new URLSearchParams({ query: words.join(' '), tags: 'story', hitsPerPage: String(limit), page: String(page) })
  if (words.length > 2) q.set('optionalWords', words.join(' '))
  if (recent) q.set('numericFilters', 'points>2')
  const d = await getJSON(`https://hn.algolia.com/api/v1/${recent ? 'search_by_date' : 'search'}?${q}`)
  const items = d.hits
    .filter((h) => h.title)
    .map((h) => ({
      id: `hn-${h.objectID}`,
      source: 'Hacker News',
      title: h.title,
      snippet: stripHtml(h.story_text ?? '').slice(0, 220),
      url: h.url || `https://news.ycombinator.com/item?id=${h.objectID}`,
      discussion: `https://news.ycombinator.com/item?id=${h.objectID}`,
      time: h.created_at,
      points: h.points,
      comments: h.num_comments,
      live: true,
    }))
  return { items, hasMore: page + 1 < (d.nbPages ?? 0) }
}

// DOMParser builds an inert document: no scripts or onerror handlers run, unlike innerHTML.
function stripHtml(s) {
  return new DOMParser().parseFromString(s, 'text/html').body.textContent ?? ''
}
