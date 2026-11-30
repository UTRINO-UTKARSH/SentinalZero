// Hard-fact checks for anything the LLM suggests. The LLM proposes, these confirm:
//   - npm / PyPI registries: does the package exist? does that version exist? latest version?
//   - OSV.dev: is a package@version already in the official vulnerability/malware databases?
// Public APIs, no keys, no credits.

const cache = new Map() // url -> { at, promise }
const TTL = 60 * 60_000

async function getJSON(url, fetchImpl) {
  const hit = cache.get(url)
  if (hit && Date.now() - hit.at < TTL) return hit.promise
  const promise = (async () => {
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(10_000) })
    if (res.status === 404) return null
    if (!res.ok) throw new Error(`${new URL(url).host} responded ${res.status}`)
    return res.json()
  })()
  cache.set(url, { at: Date.now(), promise })
  promise.catch(() => cache.delete(url))
  return promise
}

export const PKG_NAME = /^(@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]{0,213}$/i
export const VERSION = /^\d+(\.\d+){0,3}([-+.][0-9A-Za-z.-]+)?$/

const npmName = (n) => n.replace('/', '%2F')

// -> { exists, versionExists, latest }   (versionExists is null when no version was given)
export async function checkRegistry({ name, version, ecosystem }, fetchImpl = fetch) {
  if (!PKG_NAME.test(name)) return { exists: false, versionExists: null, latest: null }
  if (ecosystem === 'pypi') {
    const meta = await getJSON(`https://pypi.org/pypi/${encodeURIComponent(name)}/json`, fetchImpl)
    if (!meta) return { exists: false, versionExists: null, latest: null }
    const latest = meta.info?.version ?? null
    const versionExists = version ? Boolean(meta.releases?.[version]) : null
    return { exists: true, versionExists, latest }
  }
  const latestDoc = await getJSON(`https://registry.npmjs.org/${npmName(name)}/latest`, fetchImpl)
  if (!latestDoc) return { exists: false, versionExists: null, latest: null }
  let versionExists = null
  if (version) versionExists = version === latestDoc.version || Boolean(await getJSON(`https://registry.npmjs.org/${npmName(name)}/${encodeURIComponent(version)}`, fetchImpl))
  return { exists: true, versionExists, latest: latestDoc.version ?? null }
}

const OSV_ECO = { npm: 'npm', pypi: 'PyPI' }

// For each { name, version, ecosystem }: the OSV ids affecting it ([] = not in any official database).
export async function osvIds(pkgs, fetchImpl = fetch) {
  const queries = pkgs.map((p) => ({ package: { name: p.name, ecosystem: OSV_ECO[p.ecosystem] ?? 'npm' }, ...(p.version ? { version: p.version } : {}) }))
  if (!queries.length) return []
  const res = await fetchImpl('https://api.osv.dev/v1/querybatch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ queries }),
    signal: AbortSignal.timeout(15_000),
  })
  if (!res.ok) throw new Error(`OSV responded ${res.status}`)
  const data = await res.json()
  return data.results.map((r) => (r.vulns ?? []).map((v) => v.id))
}

export async function mapLimit(items, limit, fn) {
  const out = new Array(items.length)
  let i = 0
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (i < items.length) {
        const idx = i++
        out[idx] = await fn(items[idx], idx)
      }
    }),
  )
  return out
}
