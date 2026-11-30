// Scout agent: early community signals about packages, collected through Scrapingdog.
//   1. Google Search API      one site-restricted search over GitHub, Reddit and X  (5 credits)
//   2. Google News Search API security news / blog coverage                          (5 credits)
//   3. X Post Scraper API     engagement for the top X posts found                    (5 credits each)
//
// Verified against live responses (Nov 2026), which differ from the docs' examples:
//   - organic results carry their date in a separate `date` field ("Nov 20, 2026", "2 hours ago")
//   - many `link`s (and news `url`s) are Google redirects (google.com/url?…, google.com/goto?…);
//     they 302 to the real page, which we resolve for free (no Scrapingdog credits)
//   - Google News ignores OR / quotes: an OR-query returns 0 results, so news uses plain queries

const SECURITY_TERMS = '(malware OR compromised OR hijacked OR vulnerability OR exploit OR CVE OR backdoor OR malicious)'
const COMMUNITY_SITES = '(site:github.com OR site:reddit.com OR site:x.com OR site:twitter.com)'
const FRESHNESS = { d: 'qdr:d', w: 'qdr:w', m: 'qdr:m', y: 'qdr:y' }

const PKG_NAME = /^@?[a-z0-9][\w.-]*(\/[\w.-]+)?$/i

// What to search for. With no query, watch the user's packages; the ecosystem word ("npm")
// anchors the search so generic names like "debug" don't match unrelated "debug logging" pages.
export function buildQueries(q, packages, ecosystem = 'npm') {
  const eco = ecosystem === 'pypi' ? 'pypi' : 'npm'
  const query = q.trim()
  if (query) {
    const isPkg = PKG_NAME.test(query)
    return {
      search: isPkg ? `"${query}" ${SECURITY_TERMS}` : query,
      news: isPkg ? `${query} vulnerability` : query,
      newsTbs: FRESHNESS.y, // a specific search: allow older coverage
    }
  }
  const names = packages.slice(0, 6).map((p) => `"${p}"`)
  return {
    search: names.length ? `(${names.join(' OR ')}) ${eco} ${SECURITY_TERMS}` : `${eco} ${SECURITY_TERMS}`,
    news: `${eco} malware`, // ecosystem-wide threat news; items naming your packages get flagged in the UI
    newsTbs: FRESHNESS.m,
  }
}

function hostOf(link) {
  try {
    return new URL(link).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

const SOURCE_BY_HOST = (host) => {
  if (host === 'github.com' || host.endsWith('.github.com')) return 'GitHub'
  if (host.endsWith('reddit.com')) return 'Reddit'
  if (host === 'x.com' || host === 'twitter.com' || host === 'mobile.twitter.com') return 'X'
  return 'Blog'
}

export const sourceFromUrl = (link) => SOURCE_BY_HOST(hostOf(link))

// "https://github.com › lodash › lodash" -> "github.com"
const hostFromDisplayed = (d = '') => hostOf(d.split(' › ')[0].trim())

const GOOGLE_REDIRECT = /^https:\/\/(www\.)?google\.com\/(url|goto)\?/

export function isGoogleRedirect(url) {
  return GOOGLE_REDIRECT.test(url ?? '')
}

const redirectCache = new Map()

// Follow one Google redirect hop and return the target (plain HTTP, costs no Scrapingdog credits).
// Only google.com redirect URLs are ever fetched here.
export async function resolveRedirect(url, fetchImpl = fetch) {
  if (!isGoogleRedirect(url)) return url
  if (redirectCache.has(url)) return redirectCache.get(url)
  let out = url
  try {
    const res = await fetchImpl(url, { redirect: 'manual', headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(8000) })
    const loc = res.headers.get('location')
    if (loc && /^https?:\/\//i.test(loc) && !isGoogleRedirect(loc)) out = loc
  } catch {
    /* keep the redirect link: it still works when clicked */
  }
  redirectCache.set(url, out)
  return out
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

// Google adds " - GitHub", " - Reddit", " on X" etc. to titles; drop the trailing site name
const cleanTitle = (t = '') => t.replace(/\s+[-–|·]\s+(GitHub|Reddit|X)$/i, '').trim()

export function normalizeSearch(data) {
  const organic = (data?.organic_results ?? []).map((r) => {
    const host = isGoogleRedirect(r.link) ? hostFromDisplayed(r.displayed_link) : hostOf(r.link)
    return {
      id: `sd-g-${r.link}`,
      source: SOURCE_BY_HOST(host),
      title: cleanTitle(r.title),
      snippet: stripDatePrefix(r.snippet),
      url: r.link,
      time: parseWhen(r.date) ?? parseWhen(r.snippet),
      via: 'Scrapingdog · Google Search',
    }
  })
  const forums = (data?.discussion_and_forums ?? []).map((r) => ({
    id: `sd-f-${r.link}`,
    source: sourceFromUrl(r.link),
    title: cleanTitle(r.title ?? r.link),
    snippet: (r.extensions ?? []).join(' · '),
    url: r.link,
    time: parseWhen(r.date) ?? parseWhen((r.extensions ?? []).join(' ')),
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

export const tweetIdFrom = (url) => url?.match(/(?:x|twitter)\.com\/[^/]+\/status\/(\d+)/)?.[1] ?? null

// Credibility for an X post from its author's reach and verification.
export function xCredibility(post) {
  const reach = Math.min(0.3, Math.log10((post.followers_count ?? 0) + 1) / 20)
  return Math.round((0.4 + reach + (post.is_blue_verified ? 0.05 : 0)) * 100) / 100
}

export async function getSignals(sd, { q = '', packages = [], ecosystem = 'npm', freshness = 'm', maxXEnrich = 2, fresh = false }) {
  const queries = buildQueries(q, packages, ecosystem)
  const tbs = FRESHNESS[freshness] ?? FRESHNESS.m
  const errors = []
  let cachedAll = null // true only if every successful call came from cache

  const [web, news] = await Promise.allSettled([
    sd.call('google', { query: `${queries.search} ${COMMUNITY_SITES}`, tbs, country: 'us', language: 'en' }, { fresh }),
    sd.call('google_news', { query: queries.news, tbs: queries.newsTbs, country: 'us', language: 'en' }, { fresh }),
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

  // Replace Google redirect links with the real page (free), then re-classify by the real host
  await Promise.all(
    items.map(async (item) => {
      if (!isGoogleRedirect(item.url)) return
      const real = await resolveRedirect(item.url, sd.fetch)
      if (real === item.url) return
      item.url = real
      if (item.source !== 'News') item.source = sourceFromUrl(real)
    }),
  )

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
  return {
    items: unique,
    meta: { query: queries.search, newsQuery: queries.news, freshness, cached: Boolean(cachedAll), errors, ...sd.stats() },
  }
}
