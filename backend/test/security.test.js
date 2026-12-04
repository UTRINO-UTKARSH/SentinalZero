import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseCookies, createAuth } from '../src/auth.js'
import { redact, redactDiff } from '../src/fixer/redact.js'
import { parseManifest } from '../src/lockfiles.js'
import { runScan } from '../src/scan.js'
import { createGuard } from '../src/security.js'
import { createSpaces } from '../src/spaces.js'
import { MemoryStore } from '../src/store.js'

test('secrets of several shapes are blanked, ordinary code is not', () => {
  const secrets = [
    ['const db = "postgres://admin:S3cretPass@db.host/prod"', 'S3cretPass'],
    ['DB_PASSWORD=hunter2hunter2', 'hunter2'],
    ["headers = { 'x-api-key': 'AbCd1234EfGh5678' }", 'AbCd1234'],
    ["headers = { 'x-api': 'AbCd1234EfGh5678' }", 'AbCd1234'],
    ["const hook = 'https://hooks.slack.com/services/T000/B000/XXXXXXXXXXXX'", 'XXXXXXXX'],
    ['const apiKey = "abcdef123456"', 'abcdef123456'],
  ]
  for (const [line, secret] of secrets) {
    const r = redact([line])
    assert.ok(!r.lines[0].includes(secret), line)
    assert.ok(r.redacted.has(0), line)
  }
  const code = ['const data = yaml.load(text)', "jwt.verify(token, SECRET, { algorithms: ['HS256'] })", 'const API_KEY = process.env.API_KEY']
  assert.deepEqual(redact(code).lines, code)
  const key = redact(['-----BEGIN PRIVATE KEY-----', 'MIIEvQIBADAN', '-----END PRIVATE KEY-----', 'x = 1'])
  assert.deepEqual(key.lines, ['<redacted>', '<redacted>', '<redacted>', 'x = 1'])
  assert.equal(redactDiff(' DB_PASSWORD=hunter2hunter2\n+a = 1'), ' DB_PASSWORD=<redacted>\n+a = 1')
})

test('a malformed cookie is ignored', () => {
  assert.deepEqual(parseCookies('sz_session=%E0%A4%A; a=1'), { a: '1' })
})

test('a caller cannot dodge the rate limit by inventing X-Forwarded-For entries', () => {
  const guard = createGuard({ token: 't', trustProxy: true, limits: { default: { perMinute: 3 } } })
  const hit = (xff, headers = {}) => guard({ headers: { 'x-forwarded-for': xff, ...headers }, socket: {} }, '/api/x', { access: 'public' })
  for (let i = 0; i < 3; i++) hit(`10.0.0.${i}, 1.2.3.4`)
  assert.throws(() => hit('10.0.0.9, 1.2.3.4'), /Too many/)
  // our own website proxy (it has the token) still names each visitor
  hit('5.5.5.5, 1.2.3.4', { 'x-sz-token': 't' })
})

test('each account has its own watch list and alert history', () => {
  const spaces = createSpaces({ store: new MemoryStore(), options: () => ({ notify: async () => ({}), runScan: async () => ({}), intervalMinutes: 0 }) })
  spaces.get('alice').watcher.configure({ appName: 'alice app', packages: [{ name: 'lodash', version: '1.0.0' }] })
  spaces.get('alice').alertLog.add({ kind: 'x', package: 'lodash', title: 't' })
  assert.equal(spaces.get('bob').watcher.status().packages, 0)
  assert.equal(spaces.get('bob').alertLog.list().length, 0)
  assert.equal(spaces.get('alice').alertLog.list().length, 1)
})

test('web searches have a daily limit per account', () => {
  const auth = createAuth({ db: {}, siteUrl: '', searchesPerDay: 1 })
  auth.chargeSearch('a')
  assert.throws(() => auth.chargeSearch('a'), /limit/)
  auth.chargeSearch('b')
})

test('aliases are tested as the real package; unreadable entries are reported', () => {
  const names = (file, text) => parseManifest(file, text).packages.map((p) => `${p.name}@${p.version ?? p.range}`)
  assert.deepEqual(names('package.json', '{"dependencies":{"a":"npm:lodash@4.17.15"}}'), ['lodash@4.17.15'])
  assert.deepEqual(names('yarn.lock', '# yarn lockfile v1\n"safe@npm:lodash@4.17.15":\n  version "4.17.15"\n'), ['lodash@4.17.15'])
  assert.throws(() => parseManifest('packages.lock.json', '{"version":1,"dependencies":{}}'), /not supported/)
  assert.throws(() => parseManifest('deps.json', '{"dependencies":{"net8.0":{}}}'), /Unrecognised/)
  const r = parseManifest('requirements.txt', '-r base.txt\ngit+https://github.com/x/y.git\npyyaml==5.3\n')
  assert.deepEqual(r.packages.map((p) => p.name), ['pyyaml'])
  assert.equal(r.warnings.length, 2)
})

// fake sources: one advisory for lodash; whatever matches `down` fails
const fake = (down) => async (url) => {
  const u = String(url)
  if (down.test(u)) throw new Error('down')
  if (u.endsWith('/querybatch')) return Response.json({ results: [{ vulns: [{ id: 'GHSA-test' }] }] })
  if (u.includes('/v1/vulns/')) return Response.json({ id: 'GHSA-test', aliases: ['CVE-2020-0001'], database_specific: { severity: 'HIGH' } })
  if (u.includes('cisa.gov')) return Response.json({ vulnerabilities: [] })
  if (u.includes('api.first.org')) return Response.json({ data: [] })
  return Response.json({ 'dist-tags': { latest: '1.0.0' }, versions: { '1.0.0': {} }, time: {} })
}

// order matters: the advisory, catalog and registry answers are cached once they succeed
test('a source that is down produces a warning, not a clean result', async () => {
  const pkgs = [{ name: 'sz-test-only', version: '1.0.0', ecosystem: 'npm', direct: false }]
  const scan = await runScan(pkgs, { fetchImpl: fake(/cisa\.gov|\/v1\/vulns\/GHSA|registry\.npmjs/) })
  const text = scan.warnings.join(' ')
  assert.match(text, /advisory record/)
  assert.match(text, /Registry signals could not be checked/)
  assert.equal(scan.results[0].signalsChecked, false)
  const second = await runScan(pkgs, { fetchImpl: fake(/cisa\.gov/) })
  assert.match(second.warnings.join(' '), /CISA KEV is unreachable/)
  assert.equal(second.summary.kevUnknown, true)
})
