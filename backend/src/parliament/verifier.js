// Deterministic verification. No model is involved: registries, OSV, GitHub Advisories, CISA KEV and
// version arithmetic decide what may be called verified. A source that can't be reached is recorded
// as unavailable, never as "nothing found".
import { kev } from '../enrich.js'
import { npmInfo, pypiInfo, registrySignals } from '../registry.js'
import { remediation } from '../remedy.js'
import { assess, cleanProfile } from '../risk.js'
import { normalizeOsv, osvAffects } from '../scan.js'
import { covers, matchingAdvisories } from '../threatmatch.js'
import { mapLimit, osvIds } from '../verify.js'
import { TIERS } from './sources.js'

const HARD_SIGNALS = new Set(['version-removed', 'install-script-added', 'new-publisher', 'provenance-dropped', 'deprecated-security', 'yanked'])

export async function collectFacts({ name, ecosystem, installed, specs, namedIds, types }, { fetchImpl = fetch, githubToken = null } = {}) {
  const unavailable = []
  const get = async (label, fn, fallback) => {
    try {
      return await fn()
    } catch {
      unavailable.push(label)
      return fallback
    }
  }

  const info = await get('registry', () => (ecosystem === 'pypi' ? pypiInfo(name, fetchImpl) : npmInfo(name, fetchImpl)), undefined)
  const registry = { available: info !== undefined, exists: info === undefined ? null : Boolean(info), latest: info?.latest ?? null, listedClaims: null }
  const exact = specs.filter((s) => /^\d/.test(s))
  if (info && exact.length) registry.listedClaims = exact.filter((v) => info.versions[v])

  const signals = installed && registry.exists ? await get('registry', () => registrySignals({ name, version: installed, ecosystem }, { fetchImpl, checkTyposquat: false }), []) : []

  const advisory = async (id) => {
    const res = await fetchImpl(`https://api.osv.dev/v1/vulns/${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(10_000) })
    if (!res.ok) throw new Error(`OSV responded ${res.status}`)
    return res.json()
  }
  const records = new Map()
  const load = async (id) => {
    if (!records.has(id)) {
      const rec = await get('OSV', () => advisory(id), null)
      if (rec) records.set(id, rec)
    }
    return records.get(id)
  }

  let matched = []
  let otherAdvisories = 0
  if (installed) {
    const all = await get('OSV', async () => (await osvIds([{ name, version: installed, ecosystem }], fetchImpl))[0], [])
    const ids = await matchingAdvisories({ osv: all.slice(0, 30), named: namedIds, types }, async (id) => (await load(id))?.aliases ?? [])
    otherAdvisories = all.length - ids.length
    matched = await mapLimit(ids.slice(0, 5), 3, async (id) => (await load(id)) ?? { id })
  }

  // GitHub's own list, as a second official view
  const github = await get(
    'GitHub Advisories',
    async () => {
      const q = new URLSearchParams({ affects: installed ? `${name}@${installed}` : name, ecosystem: ecosystem === 'pypi' ? 'pip' : 'npm', per_page: '30' })
      const res = await fetchImpl(`https://api.github.com/advisories?${q}`, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'SentinalZero', ...(githubToken ? { Authorization: `Bearer ${githubToken}` } : {}) },
        signal: AbortSignal.timeout(10_000),
      })
      if (!res.ok) throw new Error(`GitHub responded ${res.status}`)
      return await res.json()
    },
    [],
  )
  const wanted = new Set(namedIds.map((x) => x.toUpperCase()))
  const githubMatched = (Array.isArray(github) ? github : []).filter((a) => wanted.has(String(a.ghsa_id).toUpperCase()) || wanted.has(String(a.cve_id).toUpperCase())).map((a) => a.ghsa_id)

  const cves = [...new Set(matched.flatMap((r) => [r.id, ...(r.aliases ?? [])]).filter((x) => /^CVE-/.test(x)))]
  let kevHits = {}
  if (cves.length) {
    kevHits = await kev(cves, fetchImpl)
    if (!kevHits) unavailable.push('CISA KEV')
  }
  return { registry, signals, matched, githubMatched, otherAdvisories, kev: kevHits ?? {}, unavailable: [...new Set(unavailable)] }
}

// Is THIS user's copy covered? Uses an advisory's own ranges when there is one, else the report's.
export function applicability({ name, installed, inStack, specs }, matched) {
  if (!inStack) return 'not_present'
  if (!installed) return 'unknown'
  if (matched.some((r) => !r.affected || osvAffects(r, name, installed))) return 'affected'
  const c = covers(specs, installed)
  return c === true ? 'affected' : c === false ? 'unaffected' : 'unknown'
}

// status: verified | early_warning | insufficient_evidence | contradicted | source_unavailable | not_applicable
export function verify(claim, facts, sources, { profile } = {}) {
  const app = applicability(claim, facts.matched)
  const trusted = sources.filter((s) => !s.injection)
  const origins = new Set(trusted.map((s) => s.origin))
  const reliable = trusted.some((s) => s.tier !== 'community')
  const hard = facts.signals.filter((x) => !x.upcoming && x.severity === 'high' && HARD_SIGNALS.has(x.id))

  let status
  const reasons = []
  const say = (s, why) => ((status = s), reasons.push(why))
  if (app === 'not_present') say('not_applicable', 'The package is not in your application.')
  else if (facts.registry.exists === false) say('contradicted', 'The registry has no package with this name.')
  else if (app === 'unaffected') say('not_applicable', `Your version ${claim.installed} is outside the reported range.`)
  else if (facts.matched.length && app === 'affected') say('verified', `Official advisory matches this report and your version: ${facts.matched.map((r) => r.id).join(', ')}.`)
  else if (facts.unavailable.includes('OSV') || facts.unavailable.includes('registry')) say('source_unavailable', `Could not check: ${facts.unavailable.join(', ')} unreachable. This is not an all-clear.`)
  else if (app === 'unknown') say('insufficient_evidence', 'Whether your version is affected cannot be determined from what is known.')
  else if (hard.length) say('early_warning', `No matching advisory yet, but the registry shows: ${hard.map((x) => x.title).join('; ')}.`)
  else if (origins.size >= 2 && reliable) say('early_warning', `${origins.size} independent origins report it, including a non-community source. No matching advisory yet.`)
  else say('insufficient_evidence', origins.size >= 2 ? 'Only community posts report it.' : 'Only one independent origin reports it.')
  // npm drops releases it removed from the list, so a missing version is a note, not a contradiction
  if (facts.registry.listedClaims && !facts.registry.listedClaims.length) reasons.push('The registry does not list the reported version(s): never published, or since removed.')
  if (facts.unavailable.length && status !== 'source_unavailable') reasons.push(`Not checked (unreachable): ${facts.unavailable.join(', ')}.`)
  if (sources.some((s) => s.injection)) reasons.push('A source contains text aimed at the AI; it was not counted as support.')

  const pkg = { name: claim.name, version: claim.installed, ecosystem: claim.ecosystem, direct: claim.direct, dev: claim.dev }
  const kevOf = (v) => [v.id, ...(v.aliases ?? [])].map((x) => facts.kev[x]).find(Boolean)
  const scored = (claim.installed ? facts.matched.filter((r) => r.affected) : [])
    .map((r) => normalizeOsv(r, claim.name, claim.installed))
    .map((v) => ({ v, a: assess({ ...v, kev: kevOf(v) }, pkg, cleanProfile(profile)) }))
    .sort((a, b) => b.a.priority - a.a.priority)
  const worst = scored[0]
  const malicious = facts.matched.some((r) => String(r.id).startsWith('MAL-'))
  return {
    status,
    reasons,
    applicability: app,
    // each question answered on its own; deliberately no single "confidence" percentage
    components: {
      packageIdentity: facts.registry.exists === null ? 'unknown' : facts.registry.exists ? 'exists' : 'not_found',
      versionRange: claim.specs.length ? 'stated' : 'not_stated',
      advisoryCorrespondence: facts.matched.length ? 'matched' : facts.unavailable.includes('OSV') ? 'unknown' : 'none',
      githubCorrespondence: facts.githubMatched.length ? 'matched' : facts.unavailable.includes('GitHub Advisories') ? 'unknown' : 'none',
      registryEvidence: hard.length ? 'red_flags' : facts.unavailable.includes('registry') ? 'unknown' : 'none',
      independentOrigins: origins.size,
      bestSourceTier: TIERS.find((t) => trusted.some((s) => s.tier === t)) ?? 'none',
      unavailableSources: facts.unavailable,
    },
    severity: malicious || Object.keys(facts.kev).length ? 'critical' : (worst?.v.severity ?? 'unknown'),
    risk: worst ? { priority: worst.a.priority, moneyAtRisk: worst.a.moneyAtRisk, why: worst.a.why, compliance: worst.a.compliance } : null,
    advisoryIds: facts.matched.map((r) => r.id),
    // a proposal for a person to approve; nothing is ever run
    remediation: status === 'verified' ? remediation(pkg, scored.find((x) => x.v.fixed)?.v.fixed ?? null, { malicious }) : null,
  }
}

// The parliament can hold a warning back. It can never raise one, and never overrides an advisory match.
export function applyParliament(verification, debate) {
  const s = debate?.synthesis
  if (!s) return { status: verification.status, review: 'not_reviewed', note: 'No AI review was completed; the status comes from the code checks alone.' }
  const objects = ['skeptic', 'evidence_verifier'].every((seat) => debate.assessments[seat] === 'disputed')
  if (verification.status === 'early_warning' && s.provisional_verdict !== 'verified' && objects && verification.components.registryEvidence !== 'red_flags') {
    return { status: 'insufficient_evidence', review: 'held_back', note: 'The skeptic and the evidence verifier both dispute it, and the chair could not support it.' }
  }
  const agrees = (verification.status === 'verified') === (s.provisional_verdict === 'verified')
  return { status: verification.status, review: agrees ? 'agrees' : 'disagrees', note: agrees ? null : 'The parliament’s view differs from the code checks; the code checks decide.' }
}
