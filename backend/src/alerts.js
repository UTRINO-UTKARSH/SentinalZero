// Alert history: append-only and hash-chained. Each record stores the hash of the one before it,
// so editing or deleting any past alert breaks every hash after it — verify() finds where.
// The same finding is only recorded once (by fingerprint) until its status changes.
import { createHash } from 'node:crypto'

const FILE = 'alerts.jsonl'
const GENESIS = '0'.repeat(64)
const hashOf = (prev, record) => createHash('sha256').update(prev + JSON.stringify(record)).digest('hex')

export class AlertLog {
  constructor(store) {
    this.store = store
    const all = store.lines(FILE)
    this.last = all.at(-1)?.hash ?? GENESIS
    this.seen = new Set(all.map((a) => a.record?.fingerprint).filter(Boolean))
    this.reports = all.map((a) => a.record).filter((r) => r?.refs)
  }

  // record: { kind, severity, package, version, ecosystem, title, detail, sources?, source }
  // -> the stored entry, or null if this exact finding was already recorded
  add(record) {
    const fingerprint = record.fingerprint ?? `${record.kind}|${record.ecosystem}:${record.package}@${record.version ?? ''}|${record.id ?? record.title}`
    const rec = { at: new Date().toISOString(), ...record, fingerprint }
    if (record.refs ? this.#sameReport(rec) : this.seen.has(fingerprint)) return null
    const entry = { record: rec, prev: this.last, hash: hashOf(this.last, rec) }
    this.store.append(FILE, entry)
    this.last = entry.hash
    this.seen.add(fingerprint)
    if (rec.refs) this.reports.push(rec)
    return entry
  }

  // News has no stable name for an incident. It is the same one if the status matches and either
  // the advisory ids / versions match, or (when the report has neither) it cites a page already
  // recorded or follows a similar report within a week.
  #sameReport(rec) {
    return this.reports.some((old) => {
      if (old.kind !== rec.kind || old.ecosystem !== rec.ecosystem || old.package !== rec.package || old.version !== rec.version) return false
      if (rec.refs.some((u) => old.refs.includes(u))) return true
      if (rec.incident || old.incident) return rec.incident === old.incident
      return old.types === rec.types && Math.abs(Date.parse(rec.at) - Date.parse(old.at)) < 7 * 86400_000
    })
  }

  list({ limit = 200 } = {}) {
    return this.store.lines(FILE).slice(-limit).reverse()
  }

  // -> { ok, count, brokenAt (index of the first bad record), reason }
  verify() {
    const all = this.store.lines(FILE)
    let prev = GENESIS
    for (let i = 0; i < all.length; i++) {
      const e = all[i]
      if (!e.record || e.prev !== prev) return { ok: false, count: all.length, brokenAt: i, reason: 'chain link broken (a record was removed or reordered)' }
      if (hashOf(prev, e.record) !== e.hash) return { ok: false, count: all.length, brokenAt: i, reason: 'record content was changed' }
      prev = e.hash
    }
    return { ok: true, count: all.length, brokenAt: null, reason: null }
  }
}

// Turn a scan result into alert records worth keeping (and pushing to a webhook)
export function alertsFromScan(scan, source = 'scan') {
  const out = []
  for (const r of scan.results ?? []) {
    for (const v of r.vulns ?? []) {
      if (!(v.malicious || v.kev || v.severity === 'critical' || (v.assessment?.priority ?? 0) >= 70)) continue
      out.push({
        kind: v.malicious ? 'malware' : v.kev ? 'exploited' : 'vulnerability',
        id: v.id,
        severity: v.malicious || v.kev ? 'critical' : v.severity,
        package: r.name,
        version: r.version,
        ecosystem: r.ecosystem,
        title: v.title,
        detail: v.fixed ? `Fixed in ${v.fixed}` : v.malicious ? 'Remove this version' : 'No fix yet',
        url: v.url,
        priority: v.assessment?.priority ?? null,
        moneyAtRisk: v.assessment?.moneyAtRisk ?? null,
        source,
      })
    }
    for (const s of r.signals ?? []) {
      if (s.severity !== 'high') continue
      out.push({
        kind: 'registry-signal',
        id: `${s.id}:${s.version ?? ''}`,
        severity: s.upcoming ? 'medium' : 'high',
        package: r.name,
        version: s.version ?? r.version,
        ecosystem: r.ecosystem,
        title: s.title,
        detail: s.detail,
        source,
      })
    }
  }
  return out
}

// Early warnings from the AI news filter
export function alertsFromSuspects(suspects, source = 'news') {
  return (suspects ?? [])
    .filter((s) => s.inStack && (s.status === 'early-warning' || s.status === 'confirmed'))
    .map((s) => ({
      kind: s.status === 'early-warning' ? 'early-warning' : 'news-confirmed',
      id: s.status,
      severity: s.status === 'early-warning' ? 'high' : 'critical',
      package: s.name,
      version: s.yourVersion,
      ecosystem: s.ecosystem,
      title: s.summary || `${s.name} reported in the news`,
      detail: `${s.sources.length} source(s)${s.corroboration?.length ? ` · ${s.corroboration.join(', ')}` : ''}`,
      url: s.sources[0]?.url ?? null,
      refs: s.sources.map((x) => x.url).filter(Boolean),
      incident: [...new Set([...(s.namedIds ?? []), ...(s.osvIds ?? [])])].sort().join(',') || [...(s.versions ?? [])].sort().join(','),
      types: [...(s.types ?? [])].sort().join(','),
      source,
    }))
}
