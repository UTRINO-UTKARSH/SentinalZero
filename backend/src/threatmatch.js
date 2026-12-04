// Hard rules for matching a news report to what you have installed:
//   - which versions the report is about (exact versions and ranges, operators kept)
//   - whether an OSV advisory is about the SAME problem as the report, not just the same package
import { looseCompare } from './semver.js'

const V = String.raw`\d+(?:\.\d+)+(?:[-+.][0-9A-Za-z.-]+)?`
const EXACT = new RegExp(`^${V}$`)
const PART = new RegExp(`(<=|>=|<|>)\\s*v?(${V})`, 'g')
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// "5.6.1" | "<4.17.21" | ">=1.0.0 <2.0.0" | "before 4.17.21" -> normalised spec, or null
export function cleanSpec(value) {
  const s = String(value ?? '')
    .trim()
    .slice(0, 60)
    .replace(/\b(?:before|prior to|below|earlier than)\s+/gi, '<')
    .replace(/≤/g, '<=')
    .replace(/≥/g, '>=')
  if (/[<>]/.test(s)) {
    const parts = [...s.matchAll(PART)]
    // anything left over means we didn't understand it all
    return parts.length && !s.replace(PART, '').replace(/[\s,&]|and/g, '') ? parts.map((m) => m[1] + m[2]).join(' ') : null
  }
  const exact = s.replace(/^[\^~=v\s]+/, '')
  return EXACT.test(exact) ? exact : null
}

// The model often drops the operator. If the text itself says "before X" or "fixed in X", X is the
// first SAFE version, not an affected one.
export function specFromText(spec, text) {
  if (!EXACT.test(spec)) return spec
  const v = `v?${esc(spec)}(?![\\d.]*\\d)`
  const t = String(text ?? '')
  if (new RegExp(`(?:<=|≤|up to(?: and including)?|through)\\s*${v}`, 'i').test(t)) return `<=${spec}`
  if (new RegExp(`(?:<|before|prior to|below|earlier than|fixed in|patched in|upgrade to|update to)\\s*(?:version\\s+)?${v}`, 'i').test(t)) return `<${spec}`
  return spec
}

const holds = (version, op, bound) => {
  const c = looseCompare(version, bound)
  if (c == null) return null
  return op === '<' ? c < 0 : op === '<=' ? c <= 0 : op === '>' ? c > 0 : c >= 0
}

// true: the report covers this version · false: it names only others · null: can't tell
export function covers(specs, version) {
  if (!specs.length) return null
  let unsure = false
  for (const spec of specs) {
    const parts = [...spec.matchAll(PART)]
    if (!parts.length) {
      if (looseCompare(spec, version) === 0 || spec === version) return true
      continue
    }
    const results = parts.map((m) => holds(version, m[1], m[2]))
    if (results.every((r) => r === true)) return true
    if (results.includes(null) && !results.includes(false)) unsure = true
  }
  return unsure ? null : false
}

export const advisoryIds = (text) => [
  ...new Set((String(text ?? '').match(/\b(?:CVE-\d{4}-\d{4,7}|GHSA(?:-[a-z0-9]{4}){3}|MAL-\d{4}-\d+|PYSEC-\d{4}-\d+)\b/gi) ?? []).map((s) => s.toUpperCase())),
]

const MALICIOUS_TYPES = new Set(['compromised_release', 'malicious_package', 'typosquat'])

// Which of the advisories affecting your version are about this report?
//   - one whose id (or alias) the report names, or
//   - for a report of malicious code, an OSV malware record (MAL-…)
export async function matchingAdvisories({ osv, named, types }, aliasesOf) {
  const wanted = new Set(named.map((s) => s.toUpperCase()))
  const malicious = types.some((t) => MALICIOUS_TYPES.has(t))
  const out = []
  for (const id of osv) {
    if (wanted.has(id.toUpperCase()) || (malicious && id.startsWith('MAL-'))) out.push(id)
    else if (wanted.size && (await aliasesOf(id)).some((a) => wanted.has(a.toUpperCase()))) out.push(id)
  }
  return out
}
