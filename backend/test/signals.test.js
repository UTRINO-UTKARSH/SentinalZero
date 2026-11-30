import assert from 'node:assert/strict'
import { test } from 'node:test'
import { analyzeSource, extractClaims } from '../src/evidence.js'
import { Scrapingdog } from '../src/scrapingdog.js'
import { buildQueries, getSignals, normalizeSearch, parseWhen, resolveRedirect, sourceFromUrl } from '../src/signals.js'

// Fake Scrapingdog: responses shaped like the documented examples. Records every call.
function fakeFetch(calls) {
  return async (url) => {
    const u = new URL(url)
    calls.push({ path: u.pathname, params: Object.fromEntries(u.searchParams) })
    const body = {
      '/google': {
        organic_results: [
          { title: 'chalk 5.6.1 contains malware', link: 'https://github.com/chalk/chalk/issues/1', snippet: '3 days ago — Obfuscated code in chalk@5.6.1', rank: 1 },
          { title: 'PSA chalk', link: 'https://www.reddit.com/r/javascript/comments/abc', snippet: 'Sep 8, 2025 — pin your deps', rank: 2 },
          { title: 'thread', link: 'https://x.com/someone/status/1655608985058267139', snippet: 'compromised', rank: 3 },
          { title: 'bad', link: 'javascript:alert(1)', snippet: '', rank: 4 },
        ],
        discussion_and_forums: [{ link: 'https://www.reddit.com/r/node/comments/xyz', source: 'Reddit', extensions: ['r/node', '30+ comments', '10 months ago'] }],
      },
      '/google_news': {
        news_results: [{ title: 'npm packages hijacked', snippet: 'crypto clipper', source: 'Some Outlet', lastUpdated: '19 hours ago', url: 'https://news.example.com/a' }],
      },
      '/x/post': { tweet: 'chalk@5.6.1 is compromised', created_at: '2025-09-08T14:20:00Z', likes: 10, views: 1000, followers_count: 5000, profile_handle: 'someone', is_blue_verified: true },
      '/scrape': '<html><head><title>Issue: chalk</title><meta name="description" content="Malware found"></head><body><script>evil()</script><p>The release chalk@5.6.1 contains obfuscated malware that targets crypto wallets. See CVE-2025-12345 and GHSA-2v46-p5h4-248w.</p></body></html>',
    }[u.pathname]
    if (!body) return new Response('nope', { status: 404 })
    return typeof body === 'string' ? new Response(body) : Response.json(body)
  }
}

test('builds search + news queries (news never uses OR / quotes)', () => {
  const pkg = buildQueries('chalk', [])
  assert.match(pkg.search, /^"chalk" \(malware OR/)
  assert.equal(pkg.news, 'chalk vulnerability')

  assert.equal(buildQueries('npm worm tokens', []).search, 'npm worm tokens')

  const watch = buildQueries('', ['chalk', 'debug'])
  assert.match(watch.search, /^\("chalk" OR "debug"\) npm \(malware OR/) // "npm" anchors generic names
  assert.equal(watch.news, 'npm malware')
  assert.equal(buildQueries('', ['requests'], 'pypi').news, 'pypi malware')
  for (const q of [pkg, watch]) assert.ok(!/ OR |"/.test(q.news))
})

test('live response shape: date field, redirect links classified by displayed_link, site suffix trimmed', () => {
  const items = normalizeSearch({
    organic_results: [
      { title: 'Snyk vulnerability #37035 - GitHub', displayed_link: 'https://github.com › backstage › issues', snippet: 'lodash is...', date: 'Nov 20, 2026', link: 'https://github.com/backstage/backstage/issues/37035' },
      { title: 'Repo insights - lodash - GitHub', displayed_link: 'https://github.com › lodash › lodash › insights', snippet: '...', date: '1 day ago', link: 'https://www.google.com/url?opi=1&url=CAESZ' },
      { title: 'CVE on X: "CVE-2026-1"', displayed_link: 'https://x.com › CVEnew', snippet: '...', link: 'https://www.google.com/url?url=CAESX' },
    ],
  })
  assert.equal(items[0].time.slice(0, 10), '2026-11-20')
  assert.equal(items[0].title, 'Snyk vulnerability #37035')
  assert.deepEqual(items.map((i) => i.source), ['GitHub', 'GitHub', 'X'])
  assert.ok(items[1].time)
})

test('resolveRedirect follows one google.com hop only, and never fetches other hosts', async () => {
  const seen = []
  const fetchImpl = async (url, init) => {
    seen.push(String(url))
    assert.equal(init.redirect, 'manual')
    return new Response(null, { status: 302, headers: { location: 'https://github.com/lodash/lodash/insights' } })
  }
  assert.equal(await resolveRedirect('https://www.google.com/url?url=CAESa', fetchImpl), 'https://github.com/lodash/lodash/insights')
  assert.equal(await resolveRedirect('https://github.com/a', fetchImpl), 'https://github.com/a')
  assert.equal(await resolveRedirect('https://evil.example/url?x', fetchImpl), 'https://evil.example/url?x')
  assert.deepEqual(seen, ['https://www.google.com/url?url=CAESa'])

  const broken = async () => new Response(null, { status: 302, headers: { location: 'javascript:alert(1)' } })
  assert.equal(await resolveRedirect('https://www.google.com/url?url=CAESb', broken), 'https://www.google.com/url?url=CAESb')
})

test('classifies sources and parses dates', () => {
  assert.equal(sourceFromUrl('https://github.com/a/b/issues/1'), 'GitHub')
  assert.equal(sourceFromUrl('https://old.reddit.com/r/x'), 'Reddit')
  assert.equal(sourceFromUrl('https://twitter.com/a/status/1'), 'X')
  assert.equal(sourceFromUrl('https://blog.example.com'), 'Blog')
  const now = Date.parse('2026-01-10T00:00:00Z')
  assert.equal(parseWhen('3 days ago — text', now), '2026-01-07T00:00:00.000Z')
  assert.equal(parseWhen('Sep 8, 2025 — text', now).slice(0, 10), '2025-09-08')
  assert.equal(parseWhen('no date here', now), null)
})

test('getSignals merges search, news and X enrichment; drops non-http links', async () => {
  const calls = []
  const sd = new Scrapingdog({ apiKey: 'k', fetchImpl: fakeFetch(calls) })
  const { items, meta } = await getSignals(sd, { q: 'chalk', maxXEnrich: 2 })

  assert.deepEqual(calls.map((c) => c.path).sort(), ['/google', '/google_news', '/x/post'])
  assert.equal(calls.find((c) => c.path === '/x/post').params.tweetId, '1655608985058267139')
  assert.ok(calls.every((c) => c.params.api_key === 'k'))

  const bySource = Object.groupBy(items, (i) => i.source)
  assert.equal(bySource.GitHub.length, 1)
  assert.equal(bySource.Reddit.length, 2) // organic + forum
  assert.equal(bySource.News[0].publisher, 'Some Outlet')
  assert.ok(items.every((i) => i.url.startsWith('http')))

  const x = bySource.X[0]
  assert.equal(x.author, '@someone')
  assert.equal(x.engagement.views, 1000)
  assert.ok(x.credibility > 0.6 && x.credibility <= 0.75)

  assert.equal(meta.creditsUsedToday, 15)
  assert.deepEqual(meta.errors, [])
})

test('getSignals resolves Google redirect links to the real page and re-labels the source', async () => {
  const calls = []
  const base = fakeFetch(calls)
  const fetchImpl = async (url, init) => {
    const u = new URL(url)
    if (u.hostname === 'www.google.com') return new Response(null, { status: 302, headers: { location: 'https://x.com/dev/status/42' } })
    if (u.pathname === '/google')
      return Response.json({ organic_results: [{ title: 't', displayed_link: 'https://x.com › dev', snippet: 's', link: 'https://www.google.com/url?url=CAESq' }] })
    return base(url, init)
  }
  const sd = new Scrapingdog({ apiKey: 'k', fetchImpl })
  const { items } = await getSignals(sd, { q: 'chalk', maxXEnrich: 1 })
  const x = items.find((i) => i.source === 'X')
  assert.equal(x.url, 'https://x.com/dev/status/42')
  assert.equal(calls.find((c) => c.path === '/x/post').params.tweetId, '42') // enrichment works on the resolved link
})

test("Google bot check: link kept, flagged googleLink, and Analyze refuses it without spending credits", async () => {
  const calls = []
  const base = fakeFetch(calls)
  const fetchImpl = async (url, init) => {
    const u = new URL(url)
    if (u.hostname === 'www.google.com') return new Response('<title>Google</title>Verifying your request', { status: 200 })
    if (u.pathname === '/google')
      return Response.json({ organic_results: [{ title: 't', displayed_link: 'https://github.com › a', snippet: 's', link: 'https://www.google.com/url?url=CAESbot' }] })
    return base(url, init)
  }
  const sd = new Scrapingdog({ apiKey: 'k', fetchImpl })
  const { items } = await getSignals(sd, { q: 'chalk', maxXEnrich: 0 })
  const g = items.find((i) => i.url.includes('CAESbot'))
  assert.equal(g.source, 'GitHub') // still classified from displayed_link
  assert.equal(g.googleLink, true)

  const before = sd.stats().creditsUsedToday
  await assert.rejects(analyzeSource(sd, 'https://www.google.com/url?url=CAESbot2'), (e) => e.status === 422)
  assert.equal(sd.stats().creditsUsedToday, before)
  assert.ok(!calls.some((c) => c.path === '/scrape'))
})

test('fresh=true bypasses the cache (Refresh button)', async () => {
  const calls = []
  const sd = new Scrapingdog({ apiKey: 'k', fetchImpl: fakeFetch(calls) })
  await sd.call('google', { query: 'a' })
  await sd.call('google', { query: 'a' })
  assert.equal(calls.length, 1)
  await sd.call('google', { query: 'a' }, { fresh: true })
  assert.equal(calls.length, 2)
})

test('cache avoids paying twice; budget blocks overspend', async () => {
  const calls = []
  const sd = new Scrapingdog({ apiKey: 'k', fetchImpl: fakeFetch(calls), dailyCreditLimit: 10 })
  await getSignals(sd, { q: 'chalk', maxXEnrich: 0 })
  assert.equal(sd.stats().creditsUsedToday, 10)
  const again = await getSignals(sd, { q: 'chalk', maxXEnrich: 0 })
  assert.equal(calls.length, 2) // served from cache
  assert.equal(again.meta.cached, true)
  const other = await getSignals(sd, { q: 'lodash', maxXEnrich: 0 })
  assert.equal(other.items.length, 0)
  assert.match(other.meta.errors[0], /budget reached/)
})

test('missing key -> 503, and the key never appears in errors', async () => {
  const sd = new Scrapingdog({ apiKey: '' })
  await assert.rejects(sd.call('google', { query: 'x' }), (e) => e.status === 503)

  const leaky = new Scrapingdog({ apiKey: 'SECRET123', fetchImpl: async () => new Response('', { status: 401 }) })
  await assert.rejects(leaky.call('google', { query: 'x' }), (e) => !e.message.includes('SECRET123') && /401/.test(e.message))
  assert.equal(leaky.stats().creditsUsedToday, 0) // refunded
})

test('analyzeSource scrapes a page and extracts claims; rejects bad urls', async () => {
  const sd = new Scrapingdog({ apiKey: 'k', fetchImpl: fakeFetch([]) })
  const r = await analyzeSource(sd, 'https://github.com/chalk/chalk/issues/1')
  assert.equal(r.title, 'Issue: chalk')
  assert.deepEqual(r.packages, ['chalk@5.6.1'])
  assert.deepEqual(r.ids, ['CVE-2025-12345', 'GHSA-2v46-p5h4-248w'])
  assert.ok(r.keywords.some((k) => k.keyword === 'malware'))
  assert.ok(!JSON.stringify(r).includes('evil()'))

  const x = await analyzeSource(sd, 'https://x.com/someone/status/1655608985058267139')
  assert.equal(x.via, 'Scrapingdog · X Post Scraper')

  await assert.rejects(analyzeSource(sd, 'file:///etc/passwd'), (e) => e.status === 400)
  await assert.rejects(analyzeSource(sd, 'not a url'), (e) => e.status === 400)
})

test('extractClaims ignores emails and finds scoped packages', () => {
  const c = extractClaims('Contact me@example.com. Upgrade @scope/pkg@1.2.3 now, it is malicious.')
  assert.deepEqual(c.packages, ['@scope/pkg@1.2.3'])
})
