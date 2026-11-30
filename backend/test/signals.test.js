import assert from 'node:assert/strict'
import { test } from 'node:test'
import { analyzeSource, extractClaims } from '../src/evidence.js'
import { Scrapingdog } from '../src/scrapingdog.js'
import { buildTerms, getSignals, parseWhen, sourceFromUrl } from '../src/signals.js'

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

test('builds search terms', () => {
  assert.match(buildTerms('chalk', []), /^"chalk" \(malware OR/)
  assert.equal(buildTerms('npm worm tokens', []), 'npm worm tokens')
  assert.match(buildTerms('', ['chalk', 'debug']), /^\("chalk" OR "debug"\)/)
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
