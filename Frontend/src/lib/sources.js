// Live data sources.
//   - Hacker News (Algolia search API): called straight from the browser — it only ever sees the search
//     words, never your package list.
//   - GitHub Advisories, OSV.dev, npm / PyPI: called by OUR backend (/api/advisories, /api/scan), so your
//     dependency list and IP address aren't sent from your browser to every service, and an optional
//     GITHUB_TOKEN on the server lifts GitHub's 60 requests/hour limit.
import { apiGet } from './backend'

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

/* ---------------- GitHub Advisories (via our backend) ---------------- */

export function githubAdvisories({ ecosystem, affects, severity, perPage = 30, page = 0 } = {}) {
  const q = new URLSearchParams({ perPage: String(perPage), page: String(page) })
  if (ecosystem) q.set('ecosystem', ecosystem)
  if (affects) q.set('affects', affects)
  if (severity) q.set('severity', severity)
  return apiGet(`/api/advisories?${q}`)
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
