// Parsing package lists and running a package test against OSV.
import { latestVersion, normalizeOsv, osvQueryBatch, osvVuln } from './sources'

const EXACT = /^\d+(\.\d+){0,3}([-.+][\w.]+)?$/

// "^5.3.0" -> "5.3.0", "latest" / "workspace:*" / git urls -> null (resolved to latest at scan time)
function cleanVersion(v) {
  const s = String(v ?? '').trim().replace(/^[\^~>=<v\s]+/, '')
  return EXACT.test(s) ? s : null
}

// Accepts package.json, package-lock.json, requirements.txt or a plain list
// ("chalk@5.6.1", "requests==2.31.0", "lodash 4.17.20", or just "express").
export function parsePackages(text, { fileName = '', ecosystem = 'npm' } = {}) {
  const trimmed = text.trim()
  if (trimmed.startsWith('{')) {
    const json = JSON.parse(trimmed)
    // package-lock.json v2/v3: exact installed versions of the direct dependencies
    if (json.lockfileVersion && json.packages) {
      const root = json.packages[''] ?? {}
      const names = Object.keys({ ...root.dependencies, ...root.devDependencies })
      return dedupe(
        names.map((name) => ({ name, version: json.packages[`node_modules/${name}`]?.version ?? null, ecosystem: 'npm' })),
      )
    }
    const deps = { ...json.dependencies, ...json.devDependencies }
    return dedupe(Object.entries(deps).map(([name, v]) => ({ name, version: cleanVersion(v), ecosystem: 'npm' })))
  }

  const isRequirements = /requirements.*\.txt$/i.test(fileName)
  const out = []
  for (let line of trimmed.split(/\r?\n/)) {
    line = line.replace(/#.*/, '').trim()
    if (!line || line.startsWith('-')) continue
    let m
    if ((m = line.match(/^([A-Za-z0-9_.\-[\]]+)\s*(==|>=|<=|~=|>|<)\s*([\w.*+-]+)/))) {
      out.push({ name: m[1].replace(/\[.*\]/, ''), version: m[2] === '==' ? cleanVersion(m[3]) : null, ecosystem: 'pypi' })
    } else if ((m = line.match(/^(@?[^@\s]+)@(\S+)$/))) {
      out.push({ name: m[1], version: cleanVersion(m[2]), ecosystem: 'npm' })
    } else if ((m = line.match(/^(@?[\w./-]+)(?:\s+(\S+))?$/))) {
      out.push({ name: m[1], version: cleanVersion(m[2]), ecosystem: isRequirements ? 'pypi' : ecosystem })
    }
  }
  return dedupe(out)
}

function dedupe(list) {
  const seen = new Map()
  for (const p of list) seen.set(`${p.ecosystem}:${p.name}`, p)
  return [...seen.values()]
}

export const pkgKey = (p) => `${p.ecosystem}:${p.name}`

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length)
  let i = 0
  const worker = async () => {
    while (i < items.length) {
      const idx = i++
      out[idx] = await fn(items[idx], idx)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return out
}

const SEVERITY_RANK = { critical: 0, high: 1, medium: 2, low: 3, unknown: 4 }
export const bySeverity = (a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]

// The same issue often appears under several ids (GHSA-…, PYSEC-…, CVE-…). Keep one per issue,
// preferring records with a known severity, and merge the other ids into its aliases.
function dedupeAliases(vulns) {
  const kept = []
  for (const v of [...vulns].sort(bySeverity)) {
    const ids = new Set([v.id, ...v.aliases])
    const dup = kept.find((k) => ids.has(k.id) || k.aliases.some((a) => ids.has(a)))
    if (dup) dup.aliases = [...new Set([...dup.aliases, ...ids])].filter((a) => a !== dup.id)
    else kept.push({ ...v, aliases: [...v.aliases] })
  }
  return kept
}

// Full package test: resolve versions, query OSV, fetch details, look up latest versions.
export async function runPackageTest(packages, onProgress = () => {}) {
  onProgress('Resolving versions…')
  const pkgs = await mapLimit(packages, 6, async (p) => {
    let latest = null
    try {
      latest = await latestVersion(p)
    } catch {
      /* unknown package or registry error */
    }
    return { ...p, version: p.version ?? latest, versionFrom: p.version ? 'manifest' : 'latest', latest }
  })

  const testable = pkgs.filter((p) => p.version)
  onProgress(`Checking ${testable.length} packages against OSV…`)
  const idLists = testable.length ? await osvQueryBatch(testable) : []

  const ids = [...new Set(idLists.flat())]
  onProgress(`Loading ${ids.length} advisories…`)
  const details = Object.fromEntries(
    await mapLimit(ids, 8, async (id) => {
      try {
        return [id, await osvVuln(id)]
      } catch {
        return [id, { id, summary: id }]
      }
    }),
  )

  const results = pkgs.map((p) => {
    const idx = testable.indexOf(p)
    if (idx === -1) return { ...p, status: 'error', error: 'Version not found in registry', vulns: [] }
    const vulns = dedupeAliases(idLists[idx].map((id) => normalizeOsv(details[id], p.name)))
    return { ...p, status: vulns.length ? 'vulnerable' : 'clean', vulns }
  })
  return { at: new Date().toISOString(), results }
}
