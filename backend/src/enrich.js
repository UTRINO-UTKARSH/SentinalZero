// Better prioritisation than "critical/high/medium":
//   - CVSS v3.x base score, computed from the vector OSV gives us (the standard 0-10 severity)
//   - EPSS (FIRST.org): probability the CVE is exploited in the next 30 days
//   - CISA KEV: CVEs known to be exploited in real attacks right now
// Free public APIs, no keys. Results cached.

const EPSS_TTL = 12 * 3_600_000
const KEV_TTL = 12 * 3_600_000
const KEV_URL = 'https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json'

/* ---------------- CVSS v3.0 / v3.1 base score ---------------- */

const W = {
  AV: { N: 0.85, A: 0.62, L: 0.55, P: 0.2 },
  AC: { L: 0.77, H: 0.44 },
  UI: { N: 0.85, R: 0.62 },
  CIA: { H: 0.56, L: 0.22, N: 0 },
}

function roundUp(x) {
  const i = Math.round(x * 100_000)
  return i % 10_000 === 0 ? i / 100_000 : (Math.floor(i / 10_000) + 1) / 10
}

export function cvss3Score(vector) {
  const m = Object.fromEntries(
    String(vector ?? '')
      .split('/')
      .slice(1)
      .map((p) => p.split(':')),
  )
  if (!/^CVSS:3\.[01]\//.test(vector) || !m.AV || !m.AC || !m.PR || !m.UI || !m.S || !m.C || !m.I || !m.A) return null
  const changed = m.S === 'C'
  const PR = { N: 0.85, L: changed ? 0.68 : 0.62, H: changed ? 0.5 : 0.27 }[m.PR]
  const [AV, AC, UI, C, I, A] = [W.AV[m.AV], W.AC[m.AC], W.UI[m.UI], W.CIA[m.C], W.CIA[m.I], W.CIA[m.A]]
  if ([AV, AC, PR, UI, C, I, A].some((x) => x === undefined)) return null
  const iss = 1 - (1 - C) * (1 - I) * (1 - A)
  const impact = changed ? 7.52 * (iss - 0.029) - 3.25 * (iss - 0.02) ** 15 : 6.42 * iss
  const exploitability = 8.22 * AV * AC * PR * UI
  if (impact <= 0) return 0
  return changed ? roundUp(Math.min(1.08 * (impact + exploitability), 10)) : roundUp(Math.min(impact + exploitability, 10))
}

export const severityFromScore = (s) => (s == null ? null : s >= 9 ? 'critical' : s >= 7 ? 'high' : s >= 4 ? 'medium' : s > 0 ? 'low' : 'none')

/* ---------------- EPSS ---------------- */

const epssCache = new Map() // cve -> { at, value }
// if FIRST.org is unreachable (some networks block it), don't make every scan wait for the timeout
let epssDownUntil = 0
export const epssAvailable = () => Date.now() >= epssDownUntil

export async function epss(cves, fetchImpl = fetch) {
  const out = {}
  const todo = []
  for (const c of new Set(cves.filter((c) => /^CVE-\d{4}-\d{4,}$/.test(c)))) {
    const hit = epssCache.get(c)
    if (hit && Date.now() - hit.at < EPSS_TTL) {
      if (hit.value) out[c] = hit.value
    } else todo.push(c)
  }
  for (let i = 0; i < todo.length && epssAvailable(); i += 80) {
    const batch = todo.slice(i, i + 80)
    try {
      const res = await fetchImpl(`https://api.first.org/data/v1/epss?cve=${batch.join(',')}`, { signal: AbortSignal.timeout(15_000) })
      if (!res.ok) throw new Error(`api.first.org responded ${res.status}`)
      const found = new Map(((await res.json()).data ?? []).map((d) => [d.cve, { epss: Number(d.epss), percentile: Number(d.percentile), date: d.date }]))
      for (const c of batch) {
        const v = found.get(c) ?? null
        epssCache.set(c, { at: Date.now(), value: v })
        if (v) out[c] = v
      }
    } catch {
      // EPSS is best-effort: prioritisation falls back to CVSS. Retry in 10 minutes.
      epssDownUntil = Date.now() + 10 * 60_000
    }
  }
  return out
}

/* ---------------- CISA KEV ---------------- */

let kevCache = null // { at, promise }

export function kevCatalog(fetchImpl = fetch) {
  if (kevCache && Date.now() - kevCache.at < KEV_TTL) return kevCache.promise
  const promise = (async () => {
    const res = await fetchImpl(KEV_URL, { signal: AbortSignal.timeout(30_000) })
    if (!res.ok) throw new Error(`cisa.gov responded ${res.status}`)
    const d = await res.json()
    return new Map(
      (d.vulnerabilities ?? []).map((v) => [
        v.cveID,
        { dateAdded: v.dateAdded, ransomware: v.knownRansomwareCampaignUse === 'Known', dueDate: v.dueDate, name: v.vulnerabilityName },
      ]),
    )
  })()
  kevCache = { at: Date.now(), promise }
  promise.catch(() => (kevCache = null))
  return promise
}

// -> the matches, or null when the catalog couldn't be loaded ("unknown" is not "none")
export async function kev(cves, fetchImpl = fetch) {
  try {
    const cat = await kevCatalog(fetchImpl)
    return Object.fromEntries(cves.filter((c) => cat.has(c)).map((c) => [c, cat.get(c)]))
  } catch {
    return null
  }
}
