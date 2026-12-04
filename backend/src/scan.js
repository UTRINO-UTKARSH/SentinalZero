// The package test, server-side (so the user's dependency list leaves from one place, not their browser):
//   1. resolve versions (lockfile -> exact; range -> what npm installs today; none -> latest)
//   2. OSV.dev: known vulnerabilities + malware for every package, direct and indirect
//   3. registry signals: early signs of an attack that no database lists yet
//   4. CVSS score, EPSS and CISA KEV for prioritisation, then fintech risk from the app profile
// Used by POST /api/scan, the background watcher and `npm run selfscan`.

import { assess, cleanProfile, totals } from './risk.js'
import { cvss3Score, epss, epssAvailable, kev, severityFromScore } from './enrich.js'
import { ECOSYSTEMS, MAX_PACKAGES, OSV_ECOSYSTEM } from './lockfiles.js'
import { bySignalSeverity, npmInfo, pypiInfo, registrySignals, resolveVersion } from './registry.js'
import { looseCompare, maxVersion } from './semver.js'
import { describeCwe, MALICIOUS_FLAW } from './cwe.js'
import { remediation } from './remedy.js'
import { devGuide } from './devguide.js'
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
      ...(Array.isArray(p.chain) ? { chain: p.chain.filter((x) => NAME_OK.test(String(x))).slice(0, 8) } : {}),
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

// Every affected entry for this package. GitHub Advisories list one entry per release line
// (log4j: 2.0–2.3.2, 2.4–2.12.4, 2.13–2.17.1…), so reading only the first gives the wrong fix.
const entriesFor = (v, name) => {
  const hits = (v?.affected ?? []).filter((a) => !a.package?.name || a.package.name.toLowerCase() === String(name).toLowerCase())
  return hits.length ? hits : (v?.affected ?? []).slice(0, 1)
}

// All [introduced, fixed / last_affected) groups across the entries
function groupsOf(entries) {
  const all = []
  for (const a of entries) {
    for (const r of (a.ranges ?? []).filter((x) => x.type !== 'GIT')) {
      let intro = null
      for (const e of r.events ?? []) {
        if (e.introduced !== undefined) intro = e.introduced
        const end = e.fixed ?? e.last_affected
        if (end !== undefined) {
          all.push({ introduced: intro, fixed: e.fixed ?? null, lastAffected: e.last_affected ?? null })
          intro = null
        }
      }
      if (intro !== null) all.push({ introduced: intro, fixed: null, lastAffected: null })
    }
  }
  return all
}

const contains = (g, version) => {
  const afterStart = g.introduced == null || g.introduced === '0' || (looseCompare(version, g.introduced) ?? 0) >= 0
  const beforeEnd = g.fixed ? (looseCompare(version, g.fixed) ?? -1) < 0 : g.lastAffected ? (looseCompare(version, g.lastAffected) ?? 0) <= 0 : true
  return afterStart && beforeEnd
}

// Which affected range contains `version`? -> { introduced, fixed, lastAffected } or null.
// The fix that matters is the one on YOUR release line, not the first one listed.
export function rangeFor(entries, version) {
  const all = groupsOf(Array.isArray(entries) ? entries : [entries].filter(Boolean))
  if (!all.length) return null
  if (version) {
    const hit = all.find((g) => contains(g, version))
    if (hit) return hit
  }
  // not inside any range (or unknown): the closest fix above the installed version, else the first range
  const above = version ? all.filter((g) => g.fixed && (looseCompare(g.fixed, version) ?? -1) > 0) : []
  return above.sort((a, b) => looseCompare(a.fixed, b.fixed) ?? 0)[0] ?? all[0]
}

const rangeText = (g) =>
  !g ? null : `${g.introduced && g.introduced !== '0' ? `≥ ${g.introduced}` : 'all versions'}${g.fixed ? `, < ${g.fixed}` : g.lastAffected ? `, ≤ ${g.lastAffected}` : ' (no fix yet)'}`

// Fix commits = the patch. From GIT ranges (repo + fixed commit) and references marked FIX.
function patchesOf(v) {
  const out = []
  for (const a of v.affected ?? []) {
    for (const r of a.ranges ?? []) {
      if (r.type !== 'GIT' || !/^https:\/\/(github\.com|gitlab\.com)\//.test(r.repo ?? '')) continue
      for (const e of r.events ?? []) if (e.fixed && /^[0-9a-f]{7,40}$/.test(e.fixed)) out.push(`${r.repo.replace(/\.git$/, '')}/commit/${e.fixed}`)
    }
  }
  for (const ref of v.references ?? []) if (ref.type === 'FIX' && safeUrl(ref.url)) out.push(ref.url)
  return [...new Set(out)].slice(0, 4)
}

// The code that carries the flaw, when the database names it (Go vulndb lists packages + functions;
// some PyPI/npm records list affected functions)
function codeOf(affected) {
  const es = affected?.ecosystem_specific ?? {}
  const out = []
  for (const imp of es.imports ?? []) out.push({ module: imp.path, symbols: (imp.symbols ?? []).slice(0, 12) })
  const fns = es.affected_functions ?? affected?.database_specific?.affected_functions
  if (Array.isArray(fns) && fns.length) out.push({ module: affected.package?.name ?? '', symbols: fns.slice(0, 12) })
  return out.slice(0, 6)
}

export function normalizeOsv(v, pkgName, version) {
  const malicious = v.id.startsWith('MAL-')
  const entries = entriesFor(v, pkgName)
  const affected = entries[0]
  const range = rangeFor(entries, version)
  const vector = (v.severity ?? []).find((s) => s.type === 'CVSS_V3')?.score ?? affected?.severity?.find((s) => s.type === 'CVSS_V3')?.score ?? null
  const cvss = vector ? cvss3Score(vector) : null
  const labelled = SEV[v.database_specific?.severity] ?? null
  const cwes = (v.database_specific?.cwe_ids ?? []).map(describeCwe)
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
    fixed: range?.fixed ?? null, // the fix on the installed version's release line
    introduced: range?.introduced && range.introduced !== '0' ? range.introduced : null,
    affectedRange: rangeText(range),
    flaws: malicious ? [MALICIOUS_FLAW] : cwes,
    patches: patchesOf(v),
    code: uniqBy(entries.flatMap(codeOf), (c) => c.module).slice(0, 6),
    published: v.published ?? v.modified,
    url: `https://osv.dev/vulnerability/${encodeURIComponent(v.id)}`,
    references: (v.references ?? []).map((r) => safeUrl(r.url)).filter(Boolean).slice(0, 5),
  }
}

// Does an OSV record affect name@version? Explicit version list, or any range containing it.
export function osvAffects(v, name, version) {
  const entries = (v?.affected ?? []).filter((a) => !a.package?.name || a.package.name.toLowerCase() === String(name).toLowerCase())
  if (entries.some((a) => (a.versions ?? []).some((x) => x.replace(/^v/, '') === String(version).replace(/^v/, '')))) return true
  const groups = groupsOf(entries)
  if (!groups.length) return false
  if (looseCompare(version, '0') == null) return true // can't compare: keep it
  return groups.some((g) => contains(g, String(version).replace(/^v/, '')))
}

const uniqBy = (list, key) => [...new Map(list.map((x) => [key(x), x])).values()]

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
      dup.cvssSeverity ??= v.cvssSeverity
      dup.malicious ||= v.malicious
      if (dup.severity === 'unknown' && v.severity !== 'unknown') dup.severity = v.severity
      dup.fixed ??= v.fixed
      dup.introduced ??= v.introduced
      dup.affectedRange ??= v.affectedRange
      dup.flaws = uniqBy([...(dup.flaws ?? []), ...(v.flaws ?? [])], (f) => f.id)
      dup.patches = [...new Set([...(dup.patches ?? []), ...(v.patches ?? [])])].slice(0, 4)
      dup.code = uniqBy([...(dup.code ?? []), ...(v.code ?? [])], (c) => c.module).slice(0, 6)
      dup.references = [...new Set([...dup.references, ...v.references])].slice(0, 6)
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
  let advisoriesFailed = 0
  const details = Object.fromEntries(
    await mapLimit(ids, 8, async (id) => {
      try {
        return [id, await osvVuln(id, fetchImpl)]
      } catch {
        advisoriesFailed++
        return [id, { id, summary: id }]
      }
    }),
  )
  // Go's own advisories (GO-…) carry no severity; the GitHub copy (GHSA-…) usually does
  const missing = [...new Set(Object.values(details).filter((d) => !d.database_specific?.severity && !(d.severity ?? []).length).flatMap((d) => (d.aliases ?? []).filter((a) => a.startsWith('GHSA-') && !details[a])))].slice(0, 80)
  {
    if (missing.length) onProgress(`Looking up severity for ${missing.length} advisories…`)
    const extra = await mapLimit(missing, 8, async (id) => {
      try {
        return await osvVuln(id, fetchImpl)
      } catch {
        return null
      }
    })
    const byId = new Map([...Object.values(details), ...extra.filter(Boolean)].filter((d) => d.database_specific?.severity).map((d) => [d.id, d]))
    for (const base of Object.values(details)) {
      if (base.database_specific?.severity) continue
      const d = (base.aliases ?? []).map((a) => byId.get(a)).find(Boolean)
      if (!d) continue
      base.database_specific = { ...base.database_specific, severity: d.database_specific?.severity, cwe_ids: base.database_specific?.cwe_ids ?? d.database_specific?.cwe_ids }
      if (!(base.severity ?? []).length && d.severity) base.severity = d.severity
    }
  }
  const relevant = (p, id) => p.ecosystem !== 'actions' || osvAffects(details[id], p.name, p.version)
  const vulnsOf = new Map(testable.map((p, i) => [p, dedupeAliases(idLists[i].filter((id) => relevant(p, id)).map((id) => normalizeOsv(details[id], p.name, p.version)))]))

  // malware in an indirect package: look up the latest (clean) release so the fix plan can name it
  await mapLimit(
    testable.filter((p) => !p.latest && (p.ecosystem === 'npm' || p.ecosystem === 'pypi') && vulnsOf.get(p)?.some((v) => v.malicious)),
    6,
    async (p) => {
      try {
        p.latest = (await resolveVersion({ ...p, version: null, range: null }, fetchImpl)).latest
      } catch {
        /* registry unreachable: the plan says "remove" */
      }
    },
  )

  // 3. EPSS + KEV for every CVE we found
  const cves = [...new Set([...vulnsOf.values()].flat().flatMap((v) => [v.id, ...v.aliases]).filter((x) => /^CVE-/.test(x)))]
  const [epssMap, kevResult] = cves.length ? await Promise.all([epss(cves, fetchImpl), kev(cves, fetchImpl)]) : [{}, {}]
  const kevMap = kevResult ?? {}
  if (!kevResult) warnings.push('CISA KEV is unreachable, so it is UNKNOWN whether any of these flaws are being exploited. Test again later.')
  if (advisoriesFailed) warnings.push(`${advisoriesFailed} advisory record(s) could not be loaded: their severity and fixed version are missing. Test again later.`)
  if (cves.length && !epssAvailable()) warnings.push('EPSS (api.first.org) is unreachable from this server, so exploit-probability scores are missing; priorities use CVSS and CISA KEV.')

  // 4. registry signals: direct dependencies first, then indirect, up to the limit
  const order = (p) => (p.direct === true && !p.dev ? 0 : p.direct === true ? 1 : p.direct === null ? 2 : p.dev ? 4 : 3)
  const signalTargets = resolved.filter((p) => !p.status || p.ecosystem === 'actions').sort((a, b) => order(a) - order(b)).slice(0, signalLimit)
  onProgress(`Checking registry signals for ${signalTargets.length} packages…`)
  const signalsFailed = new Set()
  const signalMap = new Map(
    await mapLimit(signalTargets, 6, async (p) => {
      try {
        return [p, (await registrySignals(p, { fetchImpl, now, checkTyposquat: p.direct !== false })).sort(bySignalSeverity)]
      } catch (e) {
        // keep what was found before the failure (e.g. a typosquat match), and remember it is incomplete
        signalsFailed.add(p)
        return [p, (e.partial ?? []).sort(bySignalSeverity)]
      }
    }),
  )
  if (signalsFailed.size) warnings.push(`Registry signals could not be checked for ${signalsFailed.size} package(s) (registry unreachable): hijack warnings may be missing.`)
  const skippedSignals = resolved.filter((p) => !p.status || p.ecosystem === 'actions').length - signalTargets.length
  if (skippedSignals > 0) warnings.push(`Registry signals were checked for ${signalTargets.length} packages (direct dependencies first); ${skippedSignals} indirect ones were only checked against OSV.`)

  // 5. assemble + assess
  const results = resolved.map((p) => {
    const signals = signalMap.get(p) ?? []
    const base = { ...p, signals, signalsChecked: signalMap.has(p) && !signalsFailed.has(p) }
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
    return { ...base, status, vulns, priority, analysis: vulns.length ? analyse(base, vulns) : null }
  })
  // 6. developer checklist for every vulnerable package (repo links come from the registry, cached)
  await mapLimit(
    results.filter((r) => r.analysis),
    6,
    async (r) => {
      let info = null
      try {
        info = r.ecosystem === 'npm' ? await npmInfo(r.name, fetchImpl) : r.ecosystem === 'pypi' ? await pypiInfo(r.name, fetchImpl) : null
      } catch {
        /* links are optional */
      }
      // malware: prefer a clean release on the SAME major line (chalk 5.6.1 -> 5.6.2, not a breaking 6.x),
      // published after the malicious one and not itself deprecated
      if (info && r.vulns.some((v) => v.malicious) && r.analysis.unfixed === 0) {
        const major = String(r.version).split('.')[0]
        const badAt = info.versions[r.version]?.time ?? null
        const same = Object.entries(info.versions)
          .filter(([v, m]) => v.split('.')[0] === major && (looseCompare(v, r.version) ?? 0) > 0 && !m.deprecated && !/-/.test(v) && (!badAt || !m.time || m.time > badAt))
          .map(([v]) => v)
        const best = maxVersion(same)
        const otherFixes = r.vulns.filter((v) => !v.malicious).map((v) => v.fixed)
        if (best && otherFixes.every((f) => !f || (looseCompare(best, f) ?? -1) >= 0)) {
          r.analysis.safeVersion = best
          r.analysis.remedy = remediation(r, best)
        }
      }
      r.analysis.dev = devGuide(r, r.vulns, r.analysis, info)
    },
  )
  results.sort((a, b) => b.priority - a.priority || Number(Boolean(b.direct)) - Number(Boolean(a.direct)) || a.name.localeCompare(b.name))
  const summary = { ...summarize(results, profile), kevUnknown: !kevResult }
  return { at: new Date(now).toISOString(), results, summary, warnings, profile }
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

// One package's verdict: the lowest version that fixes every known issue on its release line, how many
// issues that fixes, what kinds of flaws it has, and how to apply the fix in this ecosystem.
export function analyse(r, vulns) {
  const malicious = vulns.some((v) => v.malicious)
  const real = vulns.filter((v) => !v.malicious)
  const unfixed = real.filter((v) => !v.fixed)
  let target = maxVersion(real.map((v) => v.fixed))
  if (malicious) {
    // malware: any clean newer release (the registry's latest), never the compromised one
    const clean = r.latest && r.latest !== r.version ? r.latest : null
    target = clean && (!target || (looseCompare(clean, target) ?? 0) > 0) ? clean : target ?? clean
  }
  const flaws = new Map()
  for (const v of vulns) for (const f of v.flaws ?? []) flaws.set(f.id, { ...f, count: (flaws.get(f.id)?.count ?? 0) + 1 })
  const counts = { critical: 0, high: 0, medium: 0, low: 0, unknown: 0 }
  for (const v of vulns) counts[v.severity in counts ? v.severity : 'unknown']++
  return {
    safeVersion: target,
    fixesAll: Boolean(target) && unfixed.length === 0,
    fixable: real.length - unfixed.length + (malicious && target ? 1 : 0),
    unfixed: unfixed.length,
    counts,
    flaws: [...flaws.values()].sort((a, b) => b.count - a.count),
    patches: [...new Set(vulns.flatMap((v) => v.patches ?? []))].slice(0, 6),
    code: uniqBy(vulns.flatMap((v) => v.code ?? []), (c) => c.module).slice(0, 8),
    remedy: remediation(r, target, { malicious: malicious && !target }),
  }
}
