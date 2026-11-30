// Scout agent: early community signals about packages, collected through Scrapingdog.
//   1. Google Search API      one site-restricted search over GitHub, Reddit and X  (5 credits)
//   2. Google News Search API security news / blog coverage                          (5 credits)
//   3. X Post Scraper API     engagement for the top X posts found                    (5 credits each)

const SECURITY_TERMS = '(malware OR compromised OR hijacked OR vulnerability OR exploit OR CVE OR backdoor OR malicious)'
const COMMUNITY_SITES = '(site:github.com OR site:reddit.com OR site:x.com OR site:twitter.com)'
const FRESHNESS = { d: 'qdr:d', w: 'qdr:w', m: 'qdr:m', y: 'qdr:y' }

const PKG_NAME = /^@?[a-z0-9][\w.-]*(\/[\w.-]+)?$/i

// What to search for: the user's query, or (default feed) the packages they use.
export function buildTerms(q, packages) {
  const query = q.trim()
  if (query) return PKG_NAME.test(query) ? `"${query}" ${SECURITY_TERMS}` : query
  const names = packages.slice(0, 6).map((p) => `"${p}"`)
  return names.length ? `(${names.join(' OR ')}) ${SECURITY_TERMS}` : `npm ${SECURITY_TERMS}`
}

export function sourceFromUrl(link) {
  let host = ''
  try {
    host = new URL(link).hostname.replace(/^www\./, '')
  } catch {
    return 'Blog'
  }
  if (host === 'github.com' || host.endsWith('.github.com')) return 'GitHub'
  if (host.endsWith('reddit.com')) return 'Reddit'
  if (host === 'x.com' || host === 'twitter.com' || host === 'mobile.twitter.com') return 'X'
  return 'Blog'
}

const UNIT_MS = { minute: 6e4, min: 6e4, hour: 36e5, day: 864e5, week: 6048e5, month: 2592e6, year: 31536e6 }

// "19 hours ago", "3 days ago", "Sep 8, 2025" or "Sep 8, 2025 — snippet..." -> ISO string, or null
export function parseWhen(text, now = Date.now()) {
  if (!text) return null
  const rel = String(text).match(/(\d+)\s*(minute|min|hour|day|week|month|year)s?\s+ago/i)
  if (rel) return new Date(now - Number(rel[1]) * UNIT_MS[rel[2].toLowerCase()]).toISOString()
  const abs = String(text).match(/^([A-Z][a-z]{2,8}\.? \d{1,2}, \d{4})/)
  if (abs) {
    const t = Date.parse(`${abs[1].replace('.', '')} UTC`) // server timezone must not shift the day
    if (!Number.isNaN(t)) return new Date(t).toISOString()
  }
  return null
}

const stripDatePrefix = (s = '') => s.replace(/^([A-Z][a-z]{2,8}\.? \d{1,2}, \d{4}|\d+\s*\w+\s+ago)\s*[—–-]\s*/, '')

export function normalizeSearch(data) {
  const organic = (data?.organic_results ?? []).map((r) => ({
    id: `sd-g-${r.link}`,
    source: sourceFromUrl(r.link),
    title: r.title,
    snippet: stripDatePrefix(r.snippet),
    url: r.link,
    time: parseWhen(r.snippet),
    via: 'Scrapingdog · Google Search',
  }))
  const forums = (data?.discussion_and_forums ?? []).map((r) => ({
    id: `sd-f-${r.link}`,
    source: sourceFromUrl(r.link),
    title: r.title ?? r.link,
    snippet: (r.extensions ?? []).join(' · '),
    url: r.link,
    time: parseWhen((r.extensions ?? []).join(' ')),
    via: 'Scrapingdog · Google Search (forums)',
  }))
  return [...organic, ...forums].filter((i) => /^https?:\/\//.test(i.url ?? ''))
}

export function normalizeNews(data) {
  return (data?.news_results ?? [])
    .filter((r) => /^https?:\/\//.test(r.url ?? r.link ?? ''))
    .map((r) => ({
      id: `sd-n-${r.url ?? r.link}`,
      source: 'News',
      publisher: r.source,
      title: r.title,
      snippet: r.snippet ?? '',
      url: r.url ?? r.link,
      time: parseWhen(r.lastUpdated) ?? (r.date ? new Date(r.date).toISOString() : null),
      via: 'Scrapingdog · Google News Search',
    }))
}

export const tweetIdFrom = (url) => url.match(/(?:x|twitter)\.com\/[^/]+\/status\/(\d+)/)?.[1] ?? null

// Credibility for an X post from its author's reach and verification.
export function xCredibility(post) {
  const reach = Math.min(0.3, Math.log10((post.followers_count ?? 0) + 1) / 20)
  return Math.round((0.4 + reach + (post.is_blue_verified ? 0.05 : 0)) * 100) / 100
}

export async function getSignals(sd, { q = '', packages = [], freshness = 'm', maxXEnrich = 2 }) {
  const terms = buildTerms(q, packages)
  const tbs = FRESHNESS[freshness] ?? FRESHNESS.m
  const errors = []
  let cachedAll = null // true only if every successful call came from cache

  const [web, news] = await Promise.allSettled([
    sd.call('google', { query: `${terms} ${COMMUNITY_SITES}`, tbs, country: 'us', language: 'en' }),
    sd.call('google_news', { query: terms, results: 20, tbs, country: 'us', language: 'en' }),
  ])

  const items = []
  if (web.status === 'fulfilled') {
    items.push(...normalizeSearch(web.value.data))
    cachedAll = (cachedAll ?? true) && web.value.cached
  } else errors.push(`Google Search: ${web.reason.message}`)
  if (news.status === 'fulfilled') {
    items.push(...normalizeNews(news.value.data))
    cachedAll = (cachedAll ?? true) && news.value.cached
  } else errors.push(`Google News: ${news.reason.message}`)

  // Enrich the first few X posts with real engagement numbers
  const xPosts = items.filter((i) => i.source === 'X' && tweetIdFrom(i.url)).slice(0, maxXEnrich)
  await Promise.all(
    xPosts.map(async (item) => {
      try {
        const { data: p } = await sd.call('x/post', { tweetId: tweetIdFrom(item.url) })
        item.author = p.profile_handle ? `@${p.profile_handle.replace(/^@/, '')}` : p.profile_name
        item.snippet = p.tweet || item.snippet
        item.time = p.created_at ? new Date(p.created_at).toISOString() : item.time
        item.engagement = { likes: p.likes, retweets: p.retweets, views: p.views, followers: p.followers_count }
        item.verifiedAuthor = Boolean(p.is_blue_verified)
        item.credibility = xCredibility(p)
        item.via = 'Scrapingdog · Google Search + X Post Scraper'
      } catch (e) {
        errors.push(`X Post: ${e.message}`)
      }
    }),
  )

  const unique = [...new Map(items.map((i) => [i.url, { ...i, live: true }])).values()]
  return { items: unique, meta: { query: terms, freshness, cached: Boolean(cachedAll), errors, ...sd.stats() } }
}
