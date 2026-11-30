// The package test, server-side (so the user's dependency list leaves from one place, not their browser):
//   1. resolve versions (lockfile -> exact; range -> what npm installs today; none -> latest)
//   2. OSV.dev: known vulnerabilities + malware for every package, direct and indirect
//   3. registry signals: early signs of an attack that no database lists yet
//   4. CVSS score, EPSS and CISA KEV for prioritisation, then fintech risk from the app profile
// Used by POST /api/scan, the background watcher and `npm run selfscan`.

import { assess, cleanProfile, totals } from './risk.js'
import { cvss3Score, epss, epssAvailable, kev, severityFromScore } from './enrich.js'
import { ECOSYSTEMS, MAX_PACKAGES, OSV_ECOSYSTEM } from './lockfiles.js'
import { bySignalSeverity, registrySignals, resolveVersion } from './registry.js'
import { compare, parse } from './semver.js'
import { mapLimit } from './verify.js'

const NAME_OK = /^[@\w][\w.@/:+-]{0,213}$/
const VERSION_OK = /^[\w.+-]{1,64}$/
const vulnCache = new Map() // id -> { at, promise }
const VULN_TTL = 6 * 3_600_000

export function cleanPackages(list) {
  const out = []
  const seen = new Set()
  for (const p of Array.isArray(list) ? list : []) {
    if (!p || !NAME_OK.test(String(p.name ?? ''))) continue
    const ecosystem = ECOSYSTEMS.includes(p.ecosystem) ? p.ecosystem : 'npm'
    const version = VERSION_OK.test(String(p.version ?? '')) ? String(p.version) : null
    const key = `${ecosystem}:${p.name}@${version ?? ''}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({
      name: String(p.name),
      version,
      range: typeof p.range === 'string' ? p.range.slice(0, 100) : null,
      ecosystem,
      direct: p.direct === true ? true : p.direct === false ? false : null,
      dev: Boolean(p.dev),
      ...(typeof p.via === 'string' ? { via: p.via.slice(0, 214) } : {}),
      ...(typeof p.ref === 'string' ? { ref: p.ref.slice(0, 100) } : {}),
    })
    if (out.length >= MAX_PACKAGES) break
  }
  return out
}

/* ---------------- OSV ---------------- */

async function osvBatch(pkgs, fetchImpl) {
  const out = []
  const chunks = []
  for (let i = 0; i < pkgs.length; i += 500) chunks.push(pkgs.slice(i, i + 500))
  const lists = await mapLimit(chunks, 2, async (chunk) => {
    const res = await fetchImpl('https://api.osv.dev/v1/querybatch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      // GitHub Actions: OSV's version lookup doesn't evaluate ranges for this ecosystem (it missed the
      // compromised tj-actions/changed-files 45.0.7), so ask for every advisory and check ranges ourselves
      body: JSON.stringify({
        queries: chunk.map((p) => ({ package: { name: p.name, ecosystem: OSV_ECOSYSTEM[p.ecosystem] }, ...(p.ecosystem === 'actions' ? {} : { version: p.version }) })),
      }),
      signal: AbortSignal.timeout(30_000),
    })
    if (!res.ok) throw new Error(`OSV responded ${res.status}`)
    return (await res.json()).results.map((r) => (r.vulns ?? []).map((v) => v.id))
  })
  for (const l of lists) out.push(...l)
  return out
}

function osvVuln(id, fetchImpl) {
  const hit = vulnCache.get(id)
  if (hit && Date.now() - hit.at < VULN_TTL) return hit.promise
  const promise = (async () => {
    const res = await fetchImpl(`https://api.osv.dev/v1/vulns/${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(15_000) })
    if (!res.ok) throw new Error(`OSV responded ${res.status}`)
    return res.json()
  })()
  vulnCache.set(id, { at: Date.now(), promise })
  promise.catch(() => vulnCache.delete(id))
  return promise
}

const SEV = { CRITICAL: 'critical', HIGH: 'high', MODERATE: 'medium', MEDIUM: 'medium', LOW: 'low' }
const safeUrl = (u) => (/^https?:\/\//i.test(String(u ?? '')) ? String(u) : null)

export function normalizeOsv(v, pkgName) {
  const malicious = v.id.startsWith('MAL-')
  const affected = v.affected?.find((a) => a.package?.name === pkgName) ?? v.affected?.[0]
  const fixed =
    affected?.ranges
      ?.filter((r) => r.type !== 'GIT')
      .flatMap((r) => r.events)
      .find((e) => e.fixed)?.fixed ?? null
  const vector = (v.severity ?? []).find((s) => s.type === 'CVSS_V3')?.score ?? affected?.severity?.find((s) => s.type === 'CVSS_V3')?.score ?? null
  const cvss = vector ? cvss3Score(vector) : null
  const labelled = SEV[v.database_specific?.severity] ?? null
  return {
    id: v.id,
    aliases: v.aliases ?? [],
    title: v.summary || v.details?.split('\n')[0]?.slice(0, 140) || v.id,
    details: (v.details ?? '').split('\n---')[0].trim().slice(0, 2000),
    severity: malicious ? 'critical' : (labelled ?? severityFromScore(cvss) ?? 'unknown'),
    cvss,
    cvssVector: vector,
    cvssSeverity: severityFromScore(cvss),
    malicious,
    fixed,
    published: v.published ?? v.modified,
    url: `https://osv.dev/vulnerability/${encodeURIComponent(v.id)}`,
    references: (v.references ?? []).map((r) => safeUrl(r.url)).filter(Boolean).slice(0, 5),
  }
}

// Does an OSV record affect name@version? Evaluates the record's explicit version list and its
// SEMVER / ECOSYSTEM ranges (introduced / fixed / last_affected). Unparseable versions count as affected.
export function osvAffects(v, name, version) {
  const target = parse(String(version ?? '').replace(/^v/, ''))
  for (const a of v?.affected ?? []) {
    if (a.package?.name && a.package.name.toLowerCase() !== name.toLowerCase()) continue
    if ((a.versions ?? []).some((x) => x.replace(/^v/, '') === version)) return true
    for (const r of a.ranges ?? []) {
      if (r.type === 'GIT') continue
      if (!target) return true
      let start = null
      for (const e of r.events ?? []) {
        if (e.introduced !== undefined) start = e.introduced === '0' ? parse('0.0.0') : parse(e.introduced.replace(/^v/, ''))
        const end = e.fixed ?? e.last_affected
        if (end !== undefined && start) {
          const ev = parse(end.replace(/^v/, ''))
          const inside = compare(target, start) >= 0 && (!ev || (e.fixed !== undefined ? compare(target, ev) < 0 : compare(target, ev) <= 0))
          if (inside) return true
          start = null
        }
      }
      if (start && compare(target, start) >= 0) return true // introduced with no fix yet
    }
  }
  return false
}

const SEV_RANK = { critical: 0, high: 1, medium: 2, low: 3, unknown: 4, none: 5 }

// The same issue appears as GHSA-…, CVE-…, PYSEC-…: keep one, merge the other ids
function dedupeAliases(vulns) {
  const kept = []
  for (const v of [...vulns].sort((a, b) => SEV_RANK[a.severity] - SEV_RANK[b.severity] || (b.cvss ?? 0) - (a.cvss ?? 0))) {
    const ids = new Set([v.id, ...v.aliases])
    const dup = kept.find((k) => ids.has(k.id) || k.aliases.some((a) => ids.has(a)))
    if (dup) {
      dup.aliases = [...new Set([...dup.aliases, ...ids])].filter((a) => a !== dup.id)
      dup.cvss ??= v.cvss
      dup.cvssVector ??= v.cvssVector
      dup.malicious ||= v.malicious
    } else kept.push({ ...v, aliases: [...v.aliases] })
  }
  return kept
}

/* ---------------- the scan ---------------- */

export async function runScan(input, { profile: rawProfile, fetchImpl = fetch, signalLimit = 200, onProgress = () => {}, now = Date.now() } = {}) {
  const profile = cleanProfile(rawProfile)
  const packages = cleanPackages(input)
  const warnings = []
  if (!packages.length) return { at: new Date(now).toISOString(), results: [], summary: summarize([], profile), warnings: ['No packages to test.'], profile }

  // 1. versions (and latest release for direct dependencies)
  onProgress(`Resolving versions for ${packages.length} packages…`)
  const needsRegistry = (p) => (p.ecosystem === 'npm' || p.ecosystem === 'pypi') && (!p.version || p.direct !== false)
  // requestedVersion: what the user gave us (the UI matches results back to its list with it)
  const resolved = await mapLimit(packages, 8, async (p0) => {
    const p = { ...p0, requestedVersion: p0.version }
    if (!needsRegistry(p)) return { ...p, versionFrom: p.version ? 'lockfile' : null, latest: null }
    try {
      const r = await resolveVersion(p, fetchImpl)
      if (r.exists === false) return { ...p, versionFrom: null, latest: null, status: 'error', error: `Not found on ${p.ecosystem === 'npm' ? 'npm' : 'PyPI'}` }
      return { ...p, version: r.version, versionFrom: p.version ? 'lockfile' : r.versionFrom, latest: r.latest }
    } catch (e) {
      return { ...p, versionFrom: p.version ? 'lockfile' : null, latest: null, ...(p.version ? {} : { status: 'error', error: `Registry unreachable: ${e.message}` }) }
    }
  })
  if (resolved.some((p) => p.versionFrom === 'range')) {
    warnings.push('Some versions were resolved from ranges (what npm would install today). Upload your lockfile to test exactly what is installed.')
  }

  // 2. OSV
  const testable = resolved.filter((p) => p.version && !p.status)
  onProgress(`Checking ${testable.length} packages against OSV…`)
  let idLists = []
  try {
    idLists = testable.length ? await osvBatch(testable, fetchImpl) : []
  } catch (e) {
    throw Object.assign(new Error(`OSV.dev is unreachable (${e.message})`), { status: 502 })
  }
  const ids = [...new Set(idLists.flat())]
  onProgress(`Loading ${ids.length} advisories…`)
  const details = Object.fromEntries(
    await mapLimit(ids, 8, async (id) => {
      try {
        return [id, await osvVuln(id, fetchImpl)]
      } catch {
        return [id, { id, summary: id }]
      }
    }),
  )
  const relevant = (p, id) => p.ecosystem !== 'actions' || osvAffects(details[id], p.name, p.version)
  const vulnsOf = new Map(testable.map((p, i) => [p, dedupeAliases(idLists[i].filter((id) => relevant(p, id)).map((id) => normalizeOsv(details[id], p.name)))]))

  // 3. EPSS + KEV for every CVE we found
  const cves = [...new Set([...vulnsOf.values()].flat().flatMap((v) => [v.id, ...v.aliases]).filter((x) => /^CVE-/.test(x)))]
  const [epssMap, kevMap] = cves.length ? await Promise.all([epss(cves, fetchImpl), kev(cves, fetchImpl)]) : [{}, {}]
  if (cves.length && !epssAvailable()) warnings.push('EPSS (api.first.org) is unreachable from this server, so exploit-probability scores are missing; priorities use CVSS and CISA KEV.')

  // 4. registry signals: direct dependencies first, then indirect, up to the limit
  const order = (p) => (p.direct === true && !p.dev ? 0 : p.direct === true ? 1 : p.direct === null ? 2 : p.dev ? 4 : 3)
  const signalTargets = resolved.filter((p) => !p.status || p.ecosystem === 'actions').sort((a, b) => order(a) - order(b)).slice(0, signalLimit)
  onProgress(`Checking registry signals for ${signalTargets.length} packages…`)
  const signalMap = new Map(
    await mapLimit(signalTargets, 6, async (p) => {
      try {
        return [p, (await registrySignals(p, { fetchImpl, now, checkTyposquat: p.direct !== false })).sort(bySignalSeverity)]
      } catch {
        return [p, []]
      }
    }),
  )
  const skippedSignals = resolved.length - signalTargets.length
  if (skippedSignals > 0) warnings.push(`Registry signals were checked for ${signalTargets.length} packages (direct dependencies first); ${skippedSignals} indirect ones were only checked against OSV.`)

  // 5. assemble + assess
  const results = resolved.map((p) => {
    const signals = signalMap.get(p) ?? []
    const base = { ...p, signals, signalsChecked: signalMap.has(p) }
    if (p.status === 'error') return { ...base, vulns: [], priority: signals.length ? 60 : 0 }
    if (!p.version) return { ...base, status: 'error', error: p.ecosystem === 'actions' ? 'Not a version tag (checked for pinning only)' : 'No version to test', vulns: [], priority: signalPriority(signals) }
    const vulns = (vulnsOf.get(p) ?? [])
      .map((v) => {
        const cve = [v.id, ...v.aliases].find((x) => /^CVE-/.test(x))
        const e = cve ? epssMap[cve] : null
        const k = cve ? kevMap[cve] : null
        const enriched = { ...v, cve: cve ?? null, epss: e?.epss ?? null, epssPercentile: e?.percentile ?? null, kev: k ?? null }
        return { ...enriched, assessment: assess(enriched, p, profile) }
      })
      .sort((a, b) => b.assessment.priority - a.assessment.priority)
    const priority = Math.max(vulns[0]?.assessment.priority ?? 0, signalPriority(signals))
    const status = vulns.length ? 'vulnerable' : signals.some((s) => s.severity === 'high' && !s.upcoming) ? 'suspicious' : 'clean'
    return { ...base, status, vulns, priority }
  })
  results.sort((a, b) => b.priority - a.priority || Number(Boolean(b.direct)) - Number(Boolean(a.direct)) || a.name.localeCompare(b.name))
  return { at: new Date(now).toISOString(), results, summary: summarize(results, profile), warnings, profile }
}

function signalPriority(signals) {
  const top = signals.find((s) => !s.upcoming) ?? signals[0]
  if (!top) return 0
  return { high: top.upcoming ? 55 : 80, medium: 45, low: 15 }[top.severity] ?? 0
}

function summarize(results, profile) {
  const count = (fn) => results.filter(fn).length
  const money = totals(results, profile)
  return {
    total: results.length,
    direct: count((r) => r.direct === true),
    indirect: count((r) => r.direct === false),
    tested: count((r) => r.status !== 'error'),
    vulnerable: count((r) => r.status === 'vulnerable'),
    suspicious: count((r) => r.status === 'suspicious'),
    malware: count((r) => r.vulns.some((v) => v.malicious)),
    kev: count((r) => r.vulns.some((v) => v.kev)),
    signals: count((r) => r.signals.some((s) => s.severity !== 'low')),
    errors: count((r) => r.status === 'error'),
    moneyAtRisk: money ? { ...money, low: Math.min(money.low, money.cappedAt), high: Math.min(money.high, money.cappedAt) } : null,
  }
}
