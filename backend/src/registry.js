// Registry signals: the earliest evidence of a supply-chain attack, straight from npm / PyPI metadata,
// usually hours before any news article or advisory. Free public APIs, no keys.
//
//   version-removed      the installed version no longer exists on the registry (typical after a malicious release is pulled)
//   install-script-added this version runs code on install (preinstall/install/postinstall) and the previous one didn't
//   new-publisher        published by an account that never published this package before (hijacked maintainer?)
//   provenance-dropped   the previous version had a signed build provenance, this one doesn't (published from a laptop, not CI)
//   size-jump            the package suddenly got much bigger (injected payload?)
//   deprecated-security  the maintainers deprecated this version with a security message
//   yanked               PyPI: this release was yanked
//   very-new-release     published in the last 72 hours: not yet vetted by anyone
//   typosquat            the name is one typo away from a popular package
//   unpinned-action      GitHub Action used by a movable tag instead of a commit SHA (the tj-actions attack)

import { maxSatisfying, parse } from './semver.js'

const TTL = 30 * 60_000
const cache = new Map() // key -> { at, promise }

function cached(key, fn) {
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < TTL) return hit.promise
  const promise = fn()
  cache.set(key, { at: Date.now(), promise })
  promise.catch(() => cache.delete(key))
  if (cache.size > 5000) cache.delete(cache.keys().next().value)
  return promise
}

const npmPath = (name) => name.replace('/', '%2F')

const safeLink = (u) => (typeof u === 'string' && /^https:\/\//.test(u) ? u : null)
// "git+https://github.com/a/b.git" / { url } -> "https://github.com/a/b" (GitHub/GitLab only)
function repoUrl(r) {
  const raw = typeof r === 'string' ? r : r?.url
  const m = /(github\.com|gitlab\.com)[/:]([\w.-]+\/[\w.-]+?)(?:\.git)?(?:[#/].*)?$/.exec(String(raw ?? ''))
  return m ? `https://${m[1]}/${m[2]}` : null
}

// npm packument reduced to what we need (full documents can be megabytes)
export function npmInfo(name, fetchImpl = fetch) {
  return cached(`npm:${name}`, async () => {
    const res = await fetchImpl(`https://registry.npmjs.org/${npmPath(name)}`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(20_000) })
    if (res.status === 404) return null
    if (!res.ok) throw new Error(`registry.npmjs.org responded ${res.status}`)
    const d = await res.json()
    const versions = {}
    for (const [v, m] of Object.entries(d.versions ?? {})) {
      const s = m.scripts ?? {}
      versions[v] = {
        time: d.time?.[v] ?? null,
        publisher: m._npmUser?.name ?? null,
        publisherDomain: String(m._npmUser?.email ?? '').split('@')[1]?.toLowerCase() || null,
        // npm "trusted publishing": released by CI over OIDC, not with a personal token
        trusted: Boolean(m._npmUser?.trustedPublisher),
        installScript: Boolean(s.preinstall || s.install || s.postinstall || m.hasInstallScript),
        provenance: Boolean(m.dist?.attestations?.provenance || m.dist?.attestations),
        size: m.dist?.unpackedSize ?? null,
        deprecated: typeof m.deprecated === 'string' ? m.deprecated : null,
      }
    }
    return { name, latest: d['dist-tags']?.latest ?? null, versions, created: d.time?.created ?? null, repository: repoUrl(d.repository) }
  })
}

export function pypiInfo(name, fetchImpl = fetch) {
  return cached(`pypi:${name}`, async () => {
    const res = await fetchImpl(`https://pypi.org/pypi/${encodeURIComponent(name)}/json`, { signal: AbortSignal.timeout(20_000) })
    if (res.status === 404) return null
    if (!res.ok) throw new Error(`pypi.org responded ${res.status}`)
    const d = await res.json()
    const versions = {}
    for (const [v, files] of Object.entries(d.releases ?? {})) {
      if (!files.length) continue
      versions[v] = {
        time: files.map((f) => f.upload_time_iso_8601).sort()[0] ?? null,
        size: files.reduce((n, f) => Math.max(n, f.size ?? 0), 0) || null,
        yanked: files.every((f) => f.yanked) ? files[0].yanked_reason || 'yanked' : null,
      }
    }
    const urls = d.info?.project_urls ?? {}
    const pick = (re) => Object.entries(urls).find(([k]) => re.test(k))?.[1]
    return { name, latest: d.info?.version ?? null, versions, repository: repoUrl(pick(/source|repo|code|github/i) ?? d.info?.home_page), changelog: safeLink(pick(/change|release|history|news/i)) }
  })
}

// Weekly downloads (npm only) — used to tell a typosquat apart from a legit look-alike
function npmDownloads(name, fetchImpl) {
  return cached(`dl:${name}`, async () => {
    const res = await fetchImpl(`https://api.npmjs.org/downloads/point/last-week/${npmPath(name)}`, { signal: AbortSignal.timeout(10_000) })
    if (!res.ok) return null
    return (await res.json()).downloads ?? null
  })
}

/* ---------------- version resolution ---------------- */

// -> { version, latest, exists, versionExists }
export async function resolveVersion(p, fetchImpl = fetch) {
  if (p.ecosystem !== 'npm' && p.ecosystem !== 'pypi') return { version: p.version, latest: null, exists: null, versionExists: null }
  const info = p.ecosystem === 'npm' ? await npmInfo(p.name, fetchImpl) : await pypiInfo(p.name, fetchImpl)
  if (!info) return { version: p.version, latest: null, exists: false, versionExists: null }
  let version = p.version
  let from = p.version ? 'lockfile' : 'latest'
  if (!version && p.range && p.ecosystem === 'npm') {
    const hit = maxSatisfying(Object.keys(info.versions), p.range)
    if (hit) {
      version = hit
      from = 'range'
    }
  }
  if (!version) version = info.latest
  return { version, versionFrom: from, latest: info.latest, exists: true, versionExists: Boolean(info.versions[version]) }
}

/* ---------------- signals ---------------- */

const HOURS = 3_600_000

// The release published just before `version` (by time), ignoring pre-releases
function previousOf(info, version) {
  const t = info.versions[version]?.time
  if (!t) return null
  // prefer the same major line (backport releases on other lines are not comparable)
  const major = parse(version)?.major
  const pick = (sameMajor) => {
    let best = null
    for (const [v, m] of Object.entries(info.versions)) {
      if (v === version || !m.time || m.time >= t) continue
      const pv = parse(v)
      if (!pv || pv.pre.length || (sameMajor && pv.major !== major)) continue
      if (!best || m.time > info.versions[best].time) best = v
    }
    return best
  }
  return (major != null && pick(true)) || pick(false)
}

function npmVersionSignals(info, version, { now, label = '' }) {
  const out = []
  const m = info.versions[version]
  if (!m) {
    out.push({
      id: 'version-removed',
      severity: 'high',
      version,
      title: `${version} is no longer on npm`,
      detail: 'This version was removed from the registry. That usually happens after a malicious or broken release — reinstall from a clean lockfile.',
    })
    return out
  }
  const prevV = previousOf(info, version)
  const prev = prevV ? info.versions[prevV] : null
  const ago = m.time ? (now - Date.parse(m.time)) / HOURS : null
  if (m.deprecated && /malware|malicious|compromis|security|vulnerab|hijack|do not use/i.test(m.deprecated)) {
    out.push({ id: 'deprecated-security', severity: 'high', version, title: `${label}${version} deprecated for security`, detail: m.deprecated.slice(0, 200) })
  }
  if (prev) {
    if (m.installScript && !prev.installScript) {
      out.push({ id: 'install-script-added', severity: 'high', version, title: `${label}${version} added an install script`, detail: `Runs code during npm install; ${prevV} did not. Most npm malware runs this way.` })
    }
    const before = Object.values(info.versions).filter((x) => x.time && x.time < m.time)
    const earlier = new Set(before.map((x) => x.publisher).filter(Boolean))
    const earlierDomains = new Set(before.map((x) => x.publisherDomain).filter(Boolean))
    // Not suspicious: a move to CI trusted publishing (signed provenance), or a new account from the
    // same organisation's email domain (e.g. one @microsoft.com account replacing another)
    const benignChange = m.trusted || (m.provenance && !prev.provenance) || (m.publisherDomain && !/^(gmail|outlook|hotmail|yahoo|proton(mail)?|icloud)\./.test(m.publisherDomain) && earlierDomains.has(m.publisherDomain))
    if (m.publisher && earlier.size && !earlier.has(m.publisher) && !benignChange) {
      // big teams rotate publishers often, so a new name matters most on packages with few publishers
      out.push({ id: 'new-publisher', severity: earlier.size >= 5 ? 'medium' : 'high', version, title: `${label}${version} published by a new account`, detail: `"${m.publisher}" never published this package before. Check it's a real maintainer change, not a hijack.` })
    }
    if (prev.provenance && !m.provenance) {
      out.push({ id: 'provenance-dropped', severity: 'high', version, title: `${label}${version} has no build provenance`, detail: `${prevV} was built and signed by CI; this one was not — it may have been published from a stolen token.` })
    }
    if (prev.size && m.size && m.size > prev.size * 2 && m.size - prev.size > 100_000) {
      out.push({ id: 'size-jump', severity: 'medium', version, title: `${label}${version} is ${Math.round(m.size / prev.size)}× bigger`, detail: `${Math.round(prev.size / 1024)} KB → ${Math.round(m.size / 1024)} KB since ${prevV}.` })
    }
  }
  if (ago != null && ago < 72) {
    // on its own a new release is only informational; next to another red flag it is serious
    out.push({ id: 'very-new-release', severity: out.some((x) => x.severity === 'high') ? 'high' : 'low', version, title: `${label}${version} is only ${Math.max(1, Math.round(ago))}h old`, detail: 'New releases are where hijacks land; most are caught within 72 hours. Hold upgrades for a few days.' })
  }
  return out
}

function pypiVersionSignals(info, version, { now, label = '' }) {
  const out = []
  const m = info.versions[version]
  if (!m) {
    out.push({ id: 'version-removed', severity: 'high', version, title: `${version} is no longer on PyPI`, detail: 'This release was deleted from PyPI, which often follows a malicious upload.' })
    return out
  }
  if (m.yanked) out.push({ id: 'yanked', severity: /malware|malicious|compromis|security|vulnerab/i.test(m.yanked) ? 'high' : 'medium', version, title: `${label}${version} was yanked`, detail: String(m.yanked).slice(0, 200) })
  const prevV = previousOf(info, version)
  const prev = prevV ? info.versions[prevV] : null
  if (prev?.size && m.size && m.size > prev.size * 2 && m.size - prev.size > 100_000) {
    out.push({ id: 'size-jump', severity: 'medium', version, title: `${label}${version} is ${Math.round(m.size / prev.size)}× bigger`, detail: `Largest file grew from ${Math.round(prev.size / 1024)} KB to ${Math.round(m.size / 1024)} KB.` })
  }
  const ago = m.time ? (now - Date.parse(m.time)) / HOURS : null
  if (ago != null && ago < 72) out.push({ id: 'very-new-release', severity: out.some((x) => x.severity === 'high') ? 'high' : 'low', version, title: `${label}${version} is only ${Math.max(1, Math.round(ago))}h old`, detail: 'Brand-new releases have not been vetted yet.' })
  return out
}

// Signals for one package at its installed version (+ the latest release, which the next install would pull)
export async function registrySignals(p, { fetchImpl = fetch, now = Date.now(), checkTyposquat = true } = {}) {
  const out = []
  if (p.ecosystem === 'actions') {
    if (p.ref && !/^[0-9a-f]{40}$/.test(p.ref)) {
      out.push({
        id: 'unpinned-action',
        severity: 'medium',
        version: p.ref,
        title: `${p.name}@${p.ref} is not pinned to a commit`,
        detail: 'A tag can be moved to malicious code by whoever controls the repo (the 2025 tj-actions/changed-files attack). Pin the full commit SHA.',
      })
    }
    return out
  }
  if (checkTyposquat) out.push(...(await typosquatSignals(p, fetchImpl)))
  if (p.ecosystem !== 'npm' && p.ecosystem !== 'pypi') return out
  let info
  try {
    info = p.ecosystem === 'npm' ? await npmInfo(p.name, fetchImpl) : await pypiInfo(p.name, fetchImpl)
  } catch (e) {
    throw Object.assign(new Error(e.message), { partial: out })
  }
  if (!info) {
    out.push({ id: 'package-missing', severity: 'high', version: p.version, title: `${p.name} does not exist on ${p.ecosystem === 'npm' ? 'npm' : 'PyPI'}`, detail: 'The whole package is gone — removed for malware, or the name is wrong.' })
    return out
  }
  const fn = p.ecosystem === 'npm' ? npmVersionSignals : pypiVersionSignals
  if (p.version) out.push(...fn(info, p.version, { now }))
  if (info.latest && info.latest !== p.version && info.versions[info.latest]) {
    // the next `npm install` / `pip install -U` may pull this one
    out.push(...fn(info, info.latest, { now, label: 'Latest release ' }).map((s) => ({ ...s, upcoming: true, severity: s.severity === 'high' ? 'medium' : s.severity })))
  }
  return out
}

/* ---------------- typosquats ---------------- */

// Popular names (plus their legit look-alikes, so those aren't flagged)
const POPULAR = {
  npm: `react react-dom preact vue angular svelte next nuxt express koa fastify hapi lodash underscore ramda axios got node-fetch superagent request
    chalk debug commander yargs minimist inquirer ora colors kleur picocolors moment dayjs date-fns luxon uuid nanoid classnames clsx
    typescript webpack vite rollup esbuild babel-core @babel/core eslint prettier jest mocha chai sinon vitest cypress playwright puppeteer
    dotenv cross-env rimraf glob minimatch semver mkdirp fs-extra chokidar jsonwebtoken bcrypt bcryptjs passport cors helmet body-parser
    cookie-parser multer mongoose mongodb mysql mysql2 pg sequelize prisma redis ioredis socket.io ws ethers web3 bitcoinjs-lib
    @solana/web3.js bn.js big.js bignumber.js crypto-js tweetnacl elliptic secp256k1 bip39 hdkey viem wagmi zod yup joi ajv
    rxjs tslib core-js regenerator-runtime ansi-styles strip-ansi supports-color has-flag escape-string-regexp color-convert
    async bluebird q graceful-fs js-yaml yaml qs ms tar archiver sharp jimp cheerio jsdom marked dompurify handlebars ejs pug
    styled-components emotion tailwindcss postcss autoprefixer sass less redux react-redux zustand mobx react-router react-router-dom
    electron nodemon pm2 concurrently npm yarn pnpm coffee-script event-stream eslint-scope ua-parser-js coa rc`,
  pypi: `requests urllib3 numpy pandas scipy matplotlib seaborn scikit-learn tensorflow torch keras django flask fastapi starlette
    uvicorn gunicorn sqlalchemy psycopg2 psycopg2-binary pymysql redis celery boto3 botocore s3transfer pyyaml jinja2 markupsafe
    click rich typer pydantic attrs six setuptools wheel pip certifi idna charset-normalizer cryptography pyopenssl paramiko
    pillow beautifulsoup4 lxml selenium scrapy httpx aiohttp websockets pytest tox black flake8 mypy pylint isort coverage
    python-dateutil pytz tzdata simplejson ujson orjson web3 eth-account eth-abi pycryptodome ecdsa bitcoinlib openai anthropic
    langchain transformers tqdm colorama termcolor python-dotenv dotenv toml tomli packaging protobuf grpcio`,
}
const popularSet = Object.fromEntries(Object.entries(POPULAR).map(([k, v]) => [k, new Set(v.split(/\s+/).filter(Boolean))]))

export function editDistance(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 3
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)])
  for (let j = 1; j <= b.length; j++) d[0][j] = j
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost)
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1) // swap
    }
  }
  return d[a.length][b.length]
}

const squash = (s) => s.toLowerCase().replace(/[-_.]/g, '')

export function lookalikeOf(name, ecosystem) {
  const set = popularSet[ecosystem]
  if (!set || set.has(name)) return null
  const n = name.toLowerCase()
  for (const p of set) {
    if (n === p) return null
    if (squash(n) === squash(p) && n !== p) return p // requests vs request_s, python-dotenv vs python_dotenv
    const dist = editDistance(n, p)
    if (p.length >= 4 && dist === 1) return p
    if (p.length >= 8 && dist === 2) return p
  }
  return null
}

async function typosquatSignals(p, fetchImpl) {
  const target = lookalikeOf(p.name, p.ecosystem)
  if (!target) return []
  let detail = `"${p.name}" is one typo away from the popular "${target}". Make sure this is the package you meant.`
  let severity = 'medium'
  if (p.ecosystem === 'npm') {
    try {
      const [mine, theirs] = await Promise.all([npmDownloads(p.name, fetchImpl), npmDownloads(target, fetchImpl)])
      if (mine != null && theirs != null && theirs > 100_000 && mine < theirs / 1000) {
        severity = 'high'
        detail = `"${p.name}" has ${mine.toLocaleString()} weekly downloads vs ${theirs.toLocaleString()} for "${target}" — a classic typosquat pattern.`
      }
    } catch {
      /* downloads API is best-effort */
    }
  }
  return [{ id: 'typosquat', severity, version: p.version, title: `Possible typosquat of ${target}`, detail }]
}

export const SIGNAL_RANK = { high: 0, medium: 1, low: 2 }
export const bySignalSeverity = (a, b) => SIGNAL_RANK[a.severity] - SIGNAL_RANK[b.severity] || Number(Boolean(a.upcoming)) - Number(Boolean(b.upcoming))
