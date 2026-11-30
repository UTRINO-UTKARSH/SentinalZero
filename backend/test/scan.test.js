import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AlertLog, alertsFromScan } from '../src/alerts.js'
import { cvss3Score } from '../src/enrich.js'
import { parseManifest } from '../src/lockfiles.js'
import { formatAlerts, webhookKind } from '../src/notify.js'
import { lookalikeOf, registrySignals } from '../src/registry.js'
import { assess, cleanProfile } from '../src/risk.js'
import { runScan } from '../src/scan.js'
import { createGuard } from '../src/security.js'
import { maxSatisfying, satisfies } from '../src/semver.js'
import { MemoryStore } from '../src/store.js'
import { Watcher } from '../src/watcher.js'

/* ---------------- #2 version ranges ---------------- */

test('semver: resolves ranges the way npm does', () => {
  const versions = ['5.5.0', '5.6.0', '5.6.1', '5.6.2', '6.0.0', '6.1.0-beta.1']
  assert.equal(maxSatisfying(versions, '^5.6.0'), '5.6.2')
  assert.equal(maxSatisfying(versions, '~5.5.0'), '5.5.0')
  assert.equal(maxSatisfying(versions, '>=5.6.0 <5.6.2'), '5.6.1')
  assert.equal(maxSatisfying(versions, '5.x'), '5.6.2')
  assert.equal(maxSatisfying(versions, '*'), '6.0.0') // pre-releases excluded
  assert.equal(maxSatisfying(versions, '^4.0.0 || ^6.0.0'), '6.0.0')
  assert.equal(maxSatisfying(versions, '5.5.0 - 5.6.1'), '5.6.1')
  assert.ok(satisfies('0.2.5', '^0.2.3') && !satisfies('0.3.0', '^0.2.3'))
  assert.equal(maxSatisfying(versions, 'github:user/repo'), null)
})

/* ---------------- #1 + #12 lockfiles ---------------- */

test('lockfiles: package-lock v3 gives every installed package, direct and indirect, with exact versions', () => {
  const lock = {
    name: 'app',
    lockfileVersion: 3,
    packages: {
      '': { dependencies: { express: '^4.17.0' }, devDependencies: { jest: '^29.0.0' } },
      'node_modules/express': { version: '4.17.1' },
      'node_modules/debug': { version: '2.6.9' },
      'node_modules/express/node_modules/debug': { version: '4.4.2' },
      'node_modules/jest': { version: '29.7.0', dev: true },
      'packages/local': { link: true },
    },
  }
  const { packages } = parseManifest('package-lock.json', JSON.stringify(lock))
  const by = (n, v) => packages.find((p) => p.name === n && p.version === v)
  assert.equal(packages.length, 4)
  assert.equal(by('express', '4.17.1').direct, true)
  assert.equal(by('debug', '2.6.9').direct, false) // hoisted, but not in package.json
  assert.equal(by('debug', '4.4.2').via, 'express') // nested copy, pulled in by express
  assert.equal(by('jest', '29.7.0').dev, true)
})

test('lockfiles: package.json keeps ranges and warns; other formats parse', () => {
  const pj = parseManifest('package.json', JSON.stringify({ dependencies: { chalk: '^5.6.0', react: '18.3.1' } }))
  assert.equal(pj.packages.find((p) => p.name === 'chalk').range, '^5.6.0')
  assert.equal(pj.packages.find((p) => p.name === 'react').version, '18.3.1')
  assert.match(pj.warnings[0], /package-lock/)

  const yarn = parseManifest('yarn.lock', '# yarn lockfile v1\n\n"chalk@^5.0.0", chalk@^5.6.0:\n  version "5.6.1"\n  resolved "x"\n\n"@babel/core@^7.0.0":\n  version "7.24.0"\n')
  assert.deepEqual(yarn.packages.map((p) => `${p.name}@${p.version}`).sort(), ['@babel/core@7.24.0', 'chalk@5.6.1'])

  const pnpm = parseManifest('pnpm-lock.yaml', "lockfileVersion: '9.0'\nimporters:\n  .:\n    dependencies:\n      chalk:\n        specifier: ^5.6.0\n        version: 5.6.1\npackages:\n  chalk@5.6.1:\n    resolution: {}\n  '@types/node@20.1.0':\n    resolution: {}\n")
  assert.equal(pnpm.packages.find((p) => p.name === 'chalk').direct, true)
  assert.equal(pnpm.packages.find((p) => p.name === '@types/node').direct, false)

  const req = parseManifest('requirements.txt', 'requests==2.25.1\nDjango>=3.2 ; python_version > "3.8"\n# comment\n-r other.txt\n')
  assert.deepEqual(req.packages.map((p) => [p.name, p.version, p.range]), [['requests', '2.25.1', null], ['django', null, '>=3.2']])

  const go = parseManifest('go.mod', 'module x\n\nrequire (\n\tgithub.com/gin-gonic/gin v1.9.0\n\tgolang.org/x/net v0.10.0 // indirect\n)\n')
  assert.deepEqual(go.packages.map((p) => [p.name, p.version, p.direct, p.ecosystem]), [['github.com/gin-gonic/gin', '1.9.0', true, 'go'], ['golang.org/x/net', '0.10.0', false, 'go']])

  const cargo = parseManifest('Cargo.lock', '[[package]]\nname = "serde"\nversion = "1.0.100"\n')
  assert.equal(cargo.packages[0].ecosystem, 'cargo')

  const pom = parseManifest('pom.xml', '<project><properties><jackson.version>2.13.0</jackson.version></properties><dependencies><dependency><groupId>com.fasterxml.jackson.core</groupId><artifactId>jackson-databind</artifactId><version>${jackson.version}</version></dependency></dependencies></project>')
  assert.deepEqual([pom.packages[0].name, pom.packages[0].version], ['com.fasterxml.jackson.core:jackson-databind', '2.13.0'])

  const wf = parseManifest('ci.yml', 'jobs:\n  a:\n    steps:\n      - uses: actions/checkout@v4\n      - uses: tj-actions/changed-files@v45.0.0\n      - uses: ./local\n')
  assert.deepEqual(wf.packages.map((p) => [p.name, p.version, p.ref, p.ecosystem]), [['actions/checkout', null, 'v4', 'actions'], ['tj-actions/changed-files', '45.0.0', 'v45.0.0', 'actions']])

  assert.throws(() => parseManifest('notes.docx', 'hello'), /Unrecognised/)
})

/* ---------------- #4 registry signals ---------------- */

const HOUR = 3_600_000
const NOW = Date.parse('2026-11-30T12:00:00Z')
const iso = (hoursAgo) => new Date(NOW - hoursAgo * HOUR).toISOString()
const v = (hoursAgo, publisher, extra = {}) => ({ ...extra, _npmUser: { name: publisher }, dist: { unpackedSize: 40_000, ...(extra.dist ?? {}) } })

const PACKUMENTS = {
  chalk: {
    'dist-tags': { latest: '5.6.2' },
    time: { '5.5.0': iso(5000), '5.6.0': iso(2000), '5.6.1': iso(30), '5.6.2': iso(10) },
    versions: {
      '5.5.0': v(5000, 'sindresorhus', { dist: { attestations: { provenance: {} } } }),
      '5.6.0': v(2000, 'sindresorhus', { dist: { attestations: { provenance: {} } } }),
      // the "hijacked" release: new publisher, install script, no provenance, much bigger
      '5.6.1': v(30, 'attacker99', { scripts: { postinstall: 'node x.js' }, dist: { unpackedSize: 400_000 } }),
      '5.6.2': v(10, 'sindresorhus', { dist: { attestations: { provenance: {} } } }),
    },
  },
  lodash: { 'dist-tags': { latest: '4.17.21' }, time: { '4.17.20': iso(40000), '4.17.21': iso(30000) }, versions: { '4.17.20': v(1, 'jdalton'), '4.17.21': v(1, 'jdalton') } },
}

function fakeFetch(url, init) {
  const u = new URL(url)
  if (u.hostname === 'registry.npmjs.org') {
    const name = decodeURIComponent(u.pathname.slice(1))
    return Promise.resolve(PACKUMENTS[name] ? Response.json(PACKUMENTS[name]) : new Response('', { status: 404 }))
  }
  if (u.hostname === 'api.npmjs.org') return Promise.resolve(Response.json({ downloads: u.pathname.includes('lodahs') ? 12 : 50_000_000 }))
  if (u.hostname === 'api.osv.dev' && u.pathname === '/v1/querybatch') {
    const { queries } = JSON.parse(init.body)
    const hits = { 'lodash@4.17.20': ['GHSA-35jh-r3h4-6jhm'], 'chalk@5.6.1': ['MAL-2025-46969'] }
    return Promise.resolve(Response.json({ results: queries.map((q) => ({ vulns: (hits[`${q.package.name}@${q.version}`] ?? []).map((id) => ({ id })) })) }))
  }
  if (u.hostname === 'api.osv.dev') {
    const id = decodeURIComponent(u.pathname.split('/').pop())
    const recs = {
      'GHSA-35jh-r3h4-6jhm': { id, summary: 'Command Injection in lodash', aliases: ['CVE-2021-23337'], severity: [{ type: 'CVSS_V3', score: 'CVSS:3.1/AV:N/AC:L/PR:H/UI:N/S:U/C:H/I:H/A:H' }], database_specific: { severity: 'HIGH' }, affected: [{ package: { name: 'lodash' }, ranges: [{ type: 'SEMVER', events: [{ introduced: '0' }, { fixed: '4.17.21' }] }] }], references: [{ url: 'javascript:alert(1)' }, { url: 'https://github.com/advisories/GHSA-35jh-r3h4-6jhm' }] },
      'MAL-2025-46969': { id, summary: 'Malicious code in chalk', affected: [{ package: { name: 'chalk' } }] },
    }
    return Promise.resolve(Response.json(recs[id]))
  }
  if (u.hostname === 'api.first.org') return Promise.resolve(Response.json({ data: [{ cve: 'CVE-2021-23337', epss: '0.02', percentile: '0.8' }] }))
  if (u.hostname === 'www.cisa.gov') return Promise.resolve(Response.json({ vulnerabilities: [] }))
  return Promise.resolve(new Response('', { status: 404 }))
}

test('registry signals catch a hijacked release before any database', async () => {
  const s = await registrySignals({ name: 'chalk', version: '5.6.1', ecosystem: 'npm', direct: true }, { fetchImpl: fakeFetch, now: NOW })
  const ids = s.filter((x) => !x.upcoming).map((x) => x.id)
  for (const id of ['install-script-added', 'new-publisher', 'provenance-dropped', 'size-jump', 'very-new-release']) assert.ok(ids.includes(id), `missing ${id}`)
  assert.equal(s.find((x) => x.id === 'very-new-release' && !x.upcoming).severity, 'high') // new AND suspicious

  const gone = await registrySignals({ name: 'chalk', version: '5.6.0-gone', ecosystem: 'npm' }, { fetchImpl: fakeFetch, now: NOW })
  assert.ok(gone.some((x) => x.id === 'version-removed'))

  const clean = await registrySignals({ name: 'lodash', version: '4.17.21', ecosystem: 'npm' }, { fetchImpl: fakeFetch, now: NOW })
  assert.deepEqual(clean, [])

  const action = await registrySignals({ name: 'tj-actions/changed-files', ref: 'v45', ecosystem: 'actions' }, { now: NOW })
  assert.equal(action[0].id, 'unpinned-action')
})

test('typosquats: one typo from a popular name, but legit look-alikes are not flagged', async () => {
  assert.equal(lookalikeOf('lodahs', 'npm'), 'lodash')
  assert.equal(lookalikeOf('reqeusts', 'pypi'), 'requests')
  assert.equal(lookalikeOf('preact', 'npm'), null)
  assert.equal(lookalikeOf('react', 'npm'), null)
  const s = await registrySignals({ name: 'lodahs', version: '1.0.0', ecosystem: 'npm', direct: true }, { fetchImpl: fakeFetch, now: NOW })
  assert.equal(s[0].id, 'typosquat')
  assert.equal(s[0].severity, 'high') // 12 downloads vs 50M
})

/* ---------------- #11 + #10 prioritisation and fintech risk ---------------- */

test('CVSS 3.x base score matches the official calculator', () => {
  assert.equal(cvss3Score('CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H'), 9.8)
  assert.equal(cvss3Score('CVSS:3.1/AV:N/AC:L/PR:H/UI:N/S:U/C:H/I:H/A:H'), 7.2)
  assert.equal(cvss3Score('CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:C/C:L/I:L/A:N'), 6.1)
  assert.equal(cvss3Score('CVSS:4.0/AV:N'), null)
})

test('risk: priority and money at risk follow severity, exploitation, exposure and what the app handles', () => {
  const wallet = cleanProfile({ handles: ['wallet', 'payments'], valueAtRisk: 10_000_000 })
  const mal = assess({ malicious: true, severity: 'critical' }, { name: 'ethers', direct: true }, wallet)
  assert.equal(mal.priority, 100)
  assert.ok(mal.moneyAtRisk.high > 0)
  assert.ok(mal.compliance.some((c) => c.id.startsWith('PCI DSS')))
  const exploited = assess({ severity: 'high', kev: { dueDate: '2026-01-01' } }, { name: 'express', direct: true }, wallet)
  const notExploited = assess({ severity: 'high', epss: 0.001 }, { name: 'express', direct: true }, wallet)
  assert.ok(exploited.priority >= 85 && exploited.priority > notExploited.priority)
  const devOnly = assess({ severity: 'high', epss: 0.001 }, { name: 'jest', direct: true, dev: true }, wallet)
  assert.ok(devOnly.priority < notExploited.priority)
  assert.equal(assess({ severity: 'high' }, { name: 'x', direct: true }, cleanProfile({})).moneyAtRisk, null) // no value entered -> no ₹ figure
})

/* ---------------- the full scan ---------------- */

test('runScan: lockfile + range + registry signals + OSV + EPSS, sorted by priority, unsafe links dropped', async () => {
  const scan = await runScan(
    [
      { name: 'lodash', version: '4.17.20', ecosystem: 'npm', direct: true },
      { name: 'chalk', range: '^5.6.0', ecosystem: 'npm', direct: true },
      { name: 'lodahs', version: null, ecosystem: 'npm', direct: true },
    ],
    { fetchImpl: fakeFetch, now: NOW, profile: { handles: ['wallet'], valueAtRisk: 1_000_000 } },
  )
  const by = Object.fromEntries(scan.results.map((r) => [r.name, r]))
  assert.equal(by.chalk.version, '5.6.2') // what npm installs today for ^5.6.0
  assert.equal(by.chalk.versionFrom, 'range')
  assert.ok(by.chalk.signals.some((s) => s.id === 'very-new-release'))
  assert.equal(by.lodash.status, 'vulnerable')
  const v0 = by.lodash.vulns[0]
  assert.equal(v0.cvss, 7.2)
  assert.equal(v0.epss, 0.02)
  assert.equal(v0.fixed, '4.17.21')
  assert.deepEqual(v0.references, ['https://github.com/advisories/GHSA-35jh-r3h4-6jhm']) // javascript: link removed
  assert.ok(v0.assessment.moneyAtRisk)
  assert.equal(by.lodahs.status, 'error') // doesn't exist on npm
  assert.ok(scan.warnings.some((w) => /ranges/.test(w)))
  assert.ok(scan.results[0].priority >= scan.results[1].priority)
})

test('osvAffects evaluates OSV ranges (needed for GitHub Actions, where OSV version lookup misses)', async () => {
  const { osvAffects } = await import('../src/scan.js')
  const rec = { affected: [{ package: { name: 'tj-actions/changed-files' }, ranges: [{ type: 'ECOSYSTEM', events: [{ introduced: '0' }, { fixed: '46.0.1' }] }] }] }
  assert.equal(osvAffects(rec, 'tj-actions/changed-files', '45.0.7'), true)
  assert.equal(osvAffects(rec, 'tj-actions/changed-files', '46.0.1'), false)
  const two = { affected: [{ package: { name: 'x' }, ranges: [{ type: 'SEMVER', events: [{ introduced: '1.0.0' }, { last_affected: '1.2.0' }, { introduced: '2.0.0' }] }] }] }
  assert.equal(osvAffects(two, 'x', '1.2.0'), true)
  assert.equal(osvAffects(two, 'x', '1.5.0'), false)
  assert.equal(osvAffects(two, 'x', '2.3.0'), true) // introduced, never fixed
  assert.equal(osvAffects(two, 'other', '1.1.0'), false)
})

/* ---------------- #13 alert history ---------------- */

test('alert history is hash-chained: tampering is detected, duplicates are not re-added', () => {
  const store = new MemoryStore()
  const log = new AlertLog(store)
  assert.ok(log.add({ kind: 'malware', package: 'chalk', version: '5.6.1', ecosystem: 'npm', title: 'Malicious code', severity: 'critical' }))
  assert.equal(log.add({ kind: 'malware', package: 'chalk', version: '5.6.1', ecosystem: 'npm', title: 'Malicious code', severity: 'critical' }), null)
  log.add({ kind: 'registry-signal', package: 'debug', version: '4.4.2', ecosystem: 'npm', title: 'new publisher', severity: 'high' })
  assert.deepEqual(log.verify(), { ok: true, count: 2, brokenAt: null, reason: null })

  // someone edits the first alert to hide it
  const lines = store.files.get('alerts.jsonl')
  const first = JSON.parse(lines[0])
  first.record.severity = 'low'
  lines[0] = JSON.stringify(first)
  const v = new AlertLog(store).verify()
  assert.equal(v.ok, false)
  assert.equal(v.brokenAt, 0)

  // deleting a record breaks the chain too
  store.files.set('alerts.jsonl', [lines[1]])
  assert.equal(new AlertLog(store).verify().ok, false)
})

/* ---------------- #3 watcher + webhooks ---------------- */

test('watcher: scheduled run records new findings once and pushes them to the webhook', async () => {
  const store = new MemoryStore()
  const sent = []
  const notify = async (alerts) => (sent.push(alerts), { sent: true })
  notify.configured = true
  notify.kind = 'discord'
  const scan = { summary: {}, results: [{ name: 'chalk', version: '5.6.1', ecosystem: 'npm', vulns: [{ id: 'MAL-1', malicious: true, severity: 'critical', title: 'Malicious code' }], signals: [] }] }
  const w = new Watcher({ store, alertLog: new AlertLog(store), notify, runScan: async () => scan, intervalMinutes: 0, log: {} })
  w.configure({ enabled: true, packages: [{ name: 'chalk', version: '5.6.1', ecosystem: 'npm' }] })
  const r1 = await w.run()
  assert.equal(r1.newAlerts, 1)
  assert.equal(sent[0][0].package, 'chalk')
  const r2 = await w.run()
  assert.equal(r2.newAlerts, 0) // already known: no second notification
  assert.equal(sent.length, 1)
  assert.equal(new Watcher({ store, alertLog: new AlertLog(store), notify, runScan: async () => scan, intervalMinutes: 0 }).status().packages, 1) // survives restart
  assert.equal(alertsFromScan(scan).length, 1)
})

test('webhooks: only https; Discord/Slack payloads; no @everyone pings', () => {
  assert.equal(webhookKind('http://discord.com/api/webhooks/1/x'), null)
  assert.equal(webhookKind('https://discord.com/api/webhooks/1/x'), 'discord')
  assert.equal(webhookKind('https://hooks.slack.com/services/x'), 'slack')
  const d = formatAlerts('discord', [{ severity: 'critical', package: 'chalk', version: '5.6.1', title: '@everyone malware' }], 'Wallet')
  assert.deepEqual(d.allowed_mentions, { parse: [] })
  assert.ok(d.content.length < 2000)
})

/* ---------------- #5 API protection ---------------- */

test('guard: token, origin allow-list and rate limits', () => {
  let t = 0
  const guard = createGuard({ token: 'secret', allowedOrigins: ['http://localhost:5173'], limits: { expensive: { perMinute: 2 } }, now: () => t })
  const req = (headers = {}) => ({ headers, socket: { remoteAddress: '1.2.3.4' } })
  assert.throws(() => guard(req(), '/api/scan'), (e) => e.status === 401)
  assert.throws(() => guard(req({ 'x-sz-token': 'wrong' }), '/api/scan'), (e) => e.status === 401)
  assert.throws(() => guard(req({ 'x-sz-token': 'secret', origin: 'https://evil.example' }), '/api/scan'), (e) => e.status === 403)
  guard(req({}), '/api/health') // health needs no token
  const ok = req({ authorization: 'Bearer secret', origin: 'http://localhost:5173' })
  guard(ok, '/api/scan', { expensive: true })
  guard(ok, '/api/scan', { expensive: true })
  assert.throws(() => guard(ok, '/api/scan', { expensive: true }), (e) => e.status === 429 && e.retryAfter > 0)
  t += 60_000 // a minute later the bucket has refilled
  guard(ok, '/api/scan', { expensive: true })
})

/* ---------------- analytics: correct fix per release line, remediation, package verdict ---------------- */

test('rangeFor picks the fix on the installed release line (log4j lists one entry per line)', async () => {
  const { normalizeOsv } = await import('../src/scan.js')
  const rec = {
    id: 'GHSA-log4shell',
    summary: 'Remote code execution in log4j',
    database_specific: { severity: 'CRITICAL', cwe_ids: ['CWE-502', 'CWE-917'] },
    references: [{ type: 'FIX', url: 'https://github.com/apache/logging-log4j2/pull/608' }, { type: 'WEB', url: 'javascript:alert(1)' }],
    affected: [
      { package: { name: 'org.apache.logging.log4j:log4j-core' }, ranges: [{ type: 'ECOSYSTEM', events: [{ introduced: '2.0-beta9' }, { fixed: '2.3.2' }] }] },
      { package: { name: 'org.apache.logging.log4j:log4j-core' }, ranges: [{ type: 'ECOSYSTEM', events: [{ introduced: '2.4' }, { fixed: '2.12.4' }] }] },
      { package: { name: 'org.apache.logging.log4j:log4j-core' }, ranges: [{ type: 'ECOSYSTEM', events: [{ introduced: '2.13.0' }, { fixed: '2.17.1' }] }] },
    ],
  }
  const v = normalizeOsv(rec, 'org.apache.logging.log4j:log4j-core', '2.14.1')
  assert.equal(v.fixed, '2.17.1') // not 2.3.2 (that would be a downgrade)
  assert.equal(v.introduced, '2.13.0')
  assert.equal(v.affectedRange, '≥ 2.13.0, < 2.17.1')
  assert.deepEqual(v.flaws.map((f) => f.name), ['Deserialization of untrusted data', 'Expression language injection'])
  assert.deepEqual(v.patches, ['https://github.com/apache/logging-log4j2/pull/608'])
  assert.equal(normalizeOsv(rec, 'org.apache.logging.log4j:log4j-core', '2.10.0').fixed, '2.12.4')
})

test('remediation: the right fix for each ecosystem and install type', async () => {
  const { remediation } = await import('../src/remedy.js')
  assert.equal(remediation({ name: 'lodash', ecosystem: 'npm', direct: true }, '4.17.21').command, 'npm install lodash@4.17.21 --save-exact')
  assert.match(remediation({ name: 'chalk', ecosystem: 'npm', direct: true, dev: true }, '5.6.2').command, /--save-dev/)
  const ind = remediation({ name: 'qs', ecosystem: 'npm', direct: false, via: 'express' }, '6.14.0')
  assert.equal(ind.kind, 'override')
  assert.equal(ind.command, 'npm install express@latest')
  assert.match(ind.snippet, /"overrides"[\s\S]*"qs": "6.14.0"/)
  assert.match(remediation({ name: 'org.apache.logging.log4j:log4j-core', ecosystem: 'maven' }, '2.17.1').snippet, /<artifactId>log4j-core<\/artifactId>\s*<version>2.17.1<\/version>/)
  assert.equal(remediation({ name: 'golang.org/x/net', ecosystem: 'go' }, '0.17.0').command, 'go get golang.org/x/net@v0.17.0 && go mod tidy')
  assert.equal(remediation({ name: 'tokio', ecosystem: 'cargo' }, '1.8.4').command, 'cargo update -p tokio --precise 1.8.4')
  assert.equal(remediation({ name: 'tj-actions/changed-files', ecosystem: 'actions' }, '46.0.1').kind, 'pin')
  assert.equal(remediation({ name: 'x', ecosystem: 'npm', direct: true }, null, { malicious: true }).kind, 'remove')
})

test('analyse: the safe version fixes every issue; malware moves to the clean latest', async () => {
  const { analyse } = await import('../src/scan.js')
  const r = { name: 'lodash', version: '4.17.15', ecosystem: 'npm', direct: true, latest: '4.17.21' }
  const a = analyse(r, [
    { severity: 'high', fixed: '4.17.19', flaws: [{ id: 'CWE-1321', name: 'Prototype pollution' }] },
    { severity: 'high', fixed: '4.17.21', flaws: [{ id: 'CWE-94', name: 'Code injection' }] },
    { severity: 'medium', fixed: '4.17.21', flaws: [{ id: 'CWE-1321', name: 'Prototype pollution' }] },
  ])
  assert.equal(a.safeVersion, '4.17.21')
  assert.equal(a.fixesAll, true)
  assert.equal(a.flaws[0].name, 'Prototype pollution')
  assert.equal(a.flaws[0].count, 2)
  assert.equal(a.remedy.command, 'npm install lodash@4.17.21 --save-exact')
  const m = analyse({ name: 'chalk', version: '5.6.1', ecosystem: 'npm', direct: true, latest: '5.6.2' }, [{ severity: 'critical', malicious: true, fixed: null, flaws: [] }])
  assert.equal(m.safeVersion, '5.6.2')
  const none = analyse({ name: 'jwt-go', version: '3.2.0', ecosystem: 'go', direct: true }, [{ severity: 'high', fixed: null, flaws: [] }])
  assert.equal(none.safeVersion, null)
  assert.equal(none.remedy.kind, 'no-fix')
})
