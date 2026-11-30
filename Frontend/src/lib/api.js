// Single place the UI gets data from. Today it serves the demo scenario;
// swap these for fetch() calls to the backend when it exists.
import { demoApp, threats } from '../data/demo'

const SEVERITY_ORDER = { critical: 0, high: 1, medium: 2, low: 3 }

export async function getApp() {
  return demoApp
}

// Parse an uploaded package.json into { name: version }.
// Range prefixes (^, ~, >=) are stripped; a lockfile would give exact versions.
export function parseManifest(text) {
  const json = JSON.parse(text)
  const deps = { ...json.dependencies, ...json.devDependencies }
  return Object.fromEntries(
    Object.entries(deps).map(([k, v]) => [k, String(v).replace(/^[\^~>=<\s]+/, '')]),
  )
}

// Very small semver check: supports exact versions, "<x.y.z" and "<=x.y.z".
function inRange(version, spec) {
  const cmp = (a, b) => {
    const pa = a.split('.').map(Number)
    const pb = b.split('.').map(Number)
    for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0)
    return 0
  }
  if (spec.startsWith('<=')) return cmp(version, spec.slice(2)) <= 0
  if (spec.startsWith('<')) return cmp(version, spec.slice(1)) < 0
  return version === spec
}

// Match threats against the dependency map and rank by priority for *this* app.
export async function getThreats(dependencies) {
  return threats
    .map((t) => {
      const hits = t.packages
        .filter((p) => dependencies[p.name] && p.affected.some((s) => inRange(dependencies[p.name], s)))
        .map((p) => ({ ...p, installed: dependencies[p.name] }))
      const exposed = hits.length > 0
      return {
        ...t,
        hits,
        exposed,
        severity: exposed ? t.severity : 'low',
        moneyAtRisk: exposed ? t.moneyAtRisk : { low: 0, high: 0 },
      }
    })
    .sort(
      (a, b) =>
        Number(b.exposed) - Number(a.exposed) ||
        SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] ||
        b.moneyAtRisk.high - a.moneyAtRisk.high,
    )
}
