import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseKeys, Scrapingdog } from '../src/scrapingdog.js'

const quiet = { warn() {} }

// Fake Scrapingdog where each key behaves as configured: { status, account }
function fakeApi(behaviour) {
  const calls = []
  const fetchImpl = async (url) => {
    const u = new URL(url)
    const key = u.searchParams.get('api_key')
    calls.push({ path: u.pathname, key })
    const b = behaviour[key] ?? {}
    if (u.pathname === '/account') return b.account ? Response.json(b.account) : new Response('', { status: b.accountStatus ?? 500 })
    return b.status ? new Response('', { status: b.status }) : Response.json({ organic_results: [], from: key })
  }
  return { calls, fetchImpl }
}

test('parseKeys accepts commas, spaces, newlines and de-duplicates', () => {
  assert.deepEqual(parseKeys('a,b , c\nd', 'a', undefined, ''), ['a', 'b', 'c', 'd'])
})

test('spreads calls across keys by least used', async () => {
  const { calls, fetchImpl } = fakeApi({})
  const sd = new Scrapingdog({ apiKeys: ['k1', 'k2'], fetchImpl, log: quiet })
  await sd.call('google', { query: 'a' })
  await sd.call('google', { query: 'b' })
  assert.deepEqual(calls.map((c) => c.key), ['k1', 'k2'])
  assert.deepEqual(sd.stats().perKey.map((k) => k.usedToday), [5, 5])
})

test('invalid / exhausted / rate-limited key -> same request retried on the next key', async () => {
  for (const status of [401, 402, 403, 429]) {
    const { calls, fetchImpl } = fakeApi({ bad: { status } })
    const sd = new Scrapingdog({ apiKeys: ['bad', 'good'], fetchImpl, log: quiet })
    const { data } = await sd.call('google', { query: 'x' })
    assert.equal(data.from, 'good', `status ${status}`)
    assert.deepEqual(calls.map((c) => c.key), ['bad', 'good'])
    const s = sd.stats()
    assert.equal(s.perKey[0].usedToday, 0) // failed call refunded
    assert.equal(s.perKey[1].usedToday, 5)
    // the bad key is now parked: next request goes straight to the good key
    await sd.call('google', { query: 'y' })
    assert.equal(calls.at(-1).key, 'good')
    assert.equal(calls.length, 3)
  }
})

test('403 parks the key only for that API', async () => {
  const { calls, fetchImpl } = fakeApi({ k1: { status: 403 } })
  const sd = new Scrapingdog({ apiKeys: ['k1', 'k2'], fetchImpl, log: quiet })
  await sd.call('google', { query: 'x' })
  assert.equal(sd.stats().perKey[0].status, 'active') // still usable for other APIs
})

test('a bad request is NOT retried on other keys', async () => {
  const { calls, fetchImpl } = fakeApi({ k1: { status: 400 }, k2: { status: 400 } })
  const sd = new Scrapingdog({ apiKeys: ['k1', 'k2'], fetchImpl, log: quiet })
  await assert.rejects(sd.call('google', { query: 'x' }), /400/)
  assert.equal(calls.length, 1)
})

test('daily budget is per key; all exhausted -> clear 429 naming each key, no key leaked', async () => {
  const { fetchImpl } = fakeApi({})
  const sd = new Scrapingdog({ apiKeys: ['secretAAAA1111', 'secretBBBB2222'], dailyCreditLimit: 5, fetchImpl, log: quiet })
  await sd.call('google', { query: '1' })
  await sd.call('google', { query: '2' })
  await assert.rejects(sd.call('google', { query: '3' }), (e) => {
    assert.equal(e.status, 429)
    assert.match(e.message, /All 2 Scrapingdog keys/)
    assert.match(e.message, /key 1 \(…1111\): daily budget reached/)
    assert.ok(!e.message.includes('secretAAAA'))
    return true
  })
  assert.equal(sd.stats().dailyCreditLimit, 10)
})

test('every key failing -> the upstream error is reported', async () => {
  const { fetchImpl } = fakeApi({ k1: { status: 401 }, k2: { status: 401 } })
  const sd = new Scrapingdog({ apiKeys: ['k1', 'k2'], fetchImpl, log: quiet })
  await assert.rejects(sd.call('google', { query: 'x' }), /401 invalid/)
  assert.equal(sd.stats().activeKeys, 0)
})

test('Account API: both documented response shapes; prefers the key with most credits; skips empty keys', async () => {
  const { calls, fetchImpl } = fakeApi({
    low: { account: { remainingApiCredits: 20 } },
    high: { account: { requestLimit: 1000, requestUsed: 100, pack: 'free' } },
    empty: { account: { remainingApiCredits: 0 } },
    revoked: { accountStatus: 401 },
  })
  const sd = new Scrapingdog({ apiKeys: ['low', 'high', 'empty', 'revoked'], fetchImpl, log: quiet })
  const s = await sd.refreshAccounts()
  assert.deepEqual(s.perKey.map((k) => k.remaining), [20, 900, 0, null])
  assert.deepEqual(s.perKey.map((k) => k.status), ['active', 'active', 'no credits left', 'invalid key'])
  assert.equal(s.remainingCredits, 920)

  calls.length = 0
  await sd.call('google', { query: 'x' })
  assert.equal(calls[0].key, 'high')
  assert.equal(sd.stats().perKey[1].remaining, 895) // decremented locally after use
})
