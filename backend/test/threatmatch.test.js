import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildSuspects } from '../src/ai.js'
import { AlertLog, alertsFromSuspects } from '../src/alerts.js'
import { MemoryStore } from '../src/store.js'
import { cleanSpec, covers, specFromText } from '../src/threatmatch.js'

test('version ranges keep their meaning', () => {
  assert.equal(cleanSpec('< 4.17.21'), '<4.17.21')
  assert.equal(cleanSpec('before 4.17.21'), '<4.17.21')
  assert.equal(cleanSpec('18'), null)
  assert.equal(covers(['<4.17.21'], '4.17.15'), true)
  assert.equal(covers(['<4.17.21'], '4.17.21'), false)
  assert.equal(covers(['>=2.0.0 <3.0.0'], '2.5.0'), true)
  assert.equal(covers(['5.6.1'], '5.6.0'), false)
  assert.equal(covers([], '1.0.0'), null)
  // the model dropped the operator, but the article says it
  assert.equal(specFromText('4.17.21', 'versions < 4.17.21 affected'), '<4.17.21')
  assert.equal(specFromText('4.17.21', 'flaw fixed in version 4.17.21'), '<4.17.21')
  assert.equal(specFromText('5.6.1', 'chalk 5.6.1 compromised'), '5.6.1')
})

const run = (title, type, osv, aliases = []) => {
  const fetchImpl = async (url) => {
    const u = String(url)
    if (u.endsWith('/querybatch')) return Response.json({ results: [{ vulns: osv.map((id) => ({ id })) }] })
    if (u.includes('/v1/vulns/')) return Response.json({ aliases })
    return Response.json({ version: '4.17.15' })
  }
  const items = [{ id: 'a', title, url: 'https://one.example/x' }]
  const results = [{ id: 'a', is_threat: true, type, packages: [{ name: 'lodash', ecosystem: 'npm', versions: [] }], summary: 's', confidence: 0.9 }]
  return buildSuspects(results, items, [{ name: 'lodash', version: '4.17.15', ecosystem: 'npm' }], fetchImpl)
}

test('old unrelated advisories do not confirm a new report', async () => {
  const [s] = await run('lodash maintainer account hijacked today', 'compromised_release', ['GHSA-aaaa-bbbb-cccc'])
  assert.notEqual(s.status, 'confirmed')
  assert.equal(s.otherAdvisories, 1)
})

test('an advisory the report names, by id or alias, or a malware record, confirms it', async () => {
  assert.equal((await run('lodash CVE-2021-23337 exploited', 'vulnerability', ['GHSA-aaaa-bbbb-cccc'], ['CVE-2021-23337']))[0].status, 'confirmed')
  assert.equal((await run('lodash hijacked', 'compromised_release', ['MAL-2025-1']))[0].status, 'confirmed')
})

test('a later, different incident is recorded; the same story again is not', () => {
  const log = new AlertLog(new MemoryStore())
  const s = (url, versions) => ({ name: 'lodash', ecosystem: 'npm', yourVersion: '4.17.15', inStack: true, status: 'early-warning', types: ['compromised_release'], versions, summary: 'x', sources: [{ url }] })
  const add = (x) => Boolean(log.add(alertsFromSuspects([x])[0]))
  assert.equal(add(s('https://a.example/1', ['4.17.15'])), true)
  assert.equal(add(s('https://a.example/1', ['4.17.15'])), false) // same page
  assert.equal(add(s('https://b.example/2', ['4.17.15'])), false) // same versions, another outlet
  assert.equal(add(s('https://c.example/3', ['<5.0.0'])), true) // a different incident
  assert.equal(log.verify().ok, true)
})
