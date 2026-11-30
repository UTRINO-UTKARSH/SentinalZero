import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import EarlyWarningsPanel from '../../components/EarlyWarnings'
import { ALERT_STATUSES, scanForEarlyWarnings, useAiStatus } from '../../lib/ai'
import { Button, Empty, Icon, PageHeader, SeverityBadge, Spinner, Stat, Tag } from '../../components/ui'
import { moneyRange, safeHref, timeAgo } from '../../lib/format'
import { resultKey } from '../../lib/packages'
import { getAlerts } from '../../lib/watch'
import { githubAdvisories } from '../../lib/sources'
import { useWorkspace } from '../../lib/workspace'

const TABS = [
  { id: 'mine', label: 'Your packages' },
  { id: 'early', label: 'Early warnings' },
  { id: 'official', label: 'Official sources' },
  { id: 'history', label: 'Alert history' },
]

export default function Reports() {
  const [tab, setTab] = useState('mine')
  return (
    <>
      <PageHeader
        title="Vulnerability reports"
        subtitle="Issues affecting the packages you use, early warnings from community news (before official databases list them), and the latest official advisories."
      />
      <div className="mb-6 flex gap-1 rounded-full border border-white/[0.07] bg-zinc-900/60 p-1 sm:w-fit">
        {TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`flex-1 rounded-full px-4 py-2 text-sm font-medium transition sm:flex-none ${
              tab === t.id ? 'bg-red-600 text-white shadow-lg shadow-red-600/20' : 'text-zinc-400 hover:text-white'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tab === 'mine' && (
        <>
          <MineEarlyWarnings />
          <MyPackages />
        </>
      )}
      {tab === 'early' && <EarlyWarnings />}
      {tab === 'official' && <Official />}
      {tab === 'history' && <History />}
    </>
  )
}

/* ------------------------------------------------------------------ */
/* Your packages: results of the last package test (OSV)               */
/* ------------------------------------------------------------------ */

const SEVERITIES = ['all', 'critical', 'high', 'medium', 'low', 'unknown']

function fixCommand(r, v) {
  const target = v.fixed ?? (r.latest && r.latest !== r.version ? r.latest : null)
  if (!target) return null
  return r.ecosystem === 'pypi' ? `pip install "${r.name}==${target}"` : `npm install ${r.name}@${target} --save-exact`
}

// ① early warnings (reported in community news, not yet confirmed by OSV) come before the OSV results
function MineEarlyWarnings() {
  const { alerts } = useWorkspace()
  const ai = useAiStatus()
  if (!(alerts?.suspects ?? []).some((s) => s.inStack && ALERT_STATUSES.has(s.status))) return null
  return (
    <div className="mb-6">
      <EarlyWarningsPanel alerts={alerts} ai={ai} title="Early warnings — not yet in official databases" />
    </div>
  )
}

function MyPackages() {
  const { scan } = useWorkspace()
  const [sev, setSev] = useState('all')
  const [openId, setOpenId] = useState(null)

  const rows = useMemo(
    // highest priority first: severity × exploitation (KEV / EPSS) × exposure × what the app handles
    () => (scan?.results ?? []).flatMap((r) => r.vulns.map((v) => ({ r, v, key: `${resultKey(r)}|${v.id}` }))).sort((a, b) => (b.v.assessment?.priority ?? 0) - (a.v.assessment?.priority ?? 0)),
    [scan],
  )

  if (!scan)
    return (
      <Empty icon="⛨" title="No package test yet">
        Run a package test first, then the issues affecting your packages show up here.
        <div className="mt-4">
          <Link to="../packages" className="inline-flex rounded-full bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-500">
            Go to Package test
          </Link>
        </div>
      </Empty>
    )

  const count = (s) => rows.filter((x) => x.v.severity === s).length
  const visible = rows.filter((x) => sev === 'all' || x.v.severity === sev)

  return (
    <>
      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Open issues" value={rows.length} tone={rows.length ? 'danger' : 'safe'} sub={`in ${new Set(rows.map((x) => x.r.name)).size} of ${scan.results.length} packages · ${timeAgo(scan.at)}`} />
        <Stat label="Exploited now" value={rows.filter((x) => x.v.kev || x.v.malicious).length} tone={rows.some((x) => x.v.kev || x.v.malicious) ? 'danger' : 'safe'} sub="malware + CISA KEV" />
        <Stat label="Critical / high" value={`${count('critical')} / ${count('high')}`} tone={count('critical') ? 'danger' : count('high') ? 'warn' : 'default'} />
        <Stat label="Money at risk" value={scan.summary?.moneyAtRisk ? moneyRange(scan.summary.moneyAtRisk) : '—'} tone={scan.summary?.moneyAtRisk?.high ? 'danger' : 'default'} sub={scan.summary?.moneyAtRisk ? 'estimate from your app profile' : 'set your app profile in Package test'} />
      </div>

      <div className="mb-4 flex flex-wrap gap-2">
        {SEVERITIES.map((s) => (
          <button
            key={s}
            onClick={() => setSev(s)}
            className={`rounded-full px-3 py-1.5 text-xs font-medium capitalize transition ${
              sev === s ? 'bg-white text-black' : 'bg-white/[0.04] text-zinc-400 hover:bg-white/[0.08] hover:text-white'
            }`}
          >
            {s} <span className="opacity-60">{s === 'all' ? rows.length : count(s)}</span>
          </button>
        ))}
      </div>

      {visible.length === 0 ? (
        <Empty icon="✓" title={rows.length ? 'Nothing at this severity' : 'No known issues in your packages'}>
          {rows.length ? 'Pick another severity filter.' : 'Every tested package came back clean from OSV.'}
        </Empty>
      ) : (
        <ul className="space-y-2">
          {visible.map(({ r, v, key }) => (
            <VulnRow key={key} r={r} v={v} open={openId === key} onToggle={() => setOpenId(openId === key ? null : key)} />
          ))}
        </ul>
      )}
    </>
  )
}

function VulnRow({ r, v, open, onToggle }) {
  const [copied, setCopied] = useState(false)
  const cmd = fixCommand(r, v)
  return (
    <li className={`rounded-2xl border transition ${open ? 'border-white/15 bg-zinc-900/80' : 'border-white/[0.07] bg-zinc-900/40 hover:border-white/15'}`}>
      <button onClick={onToggle} className="flex w-full flex-wrap items-center gap-3 p-4 text-left">
        <span className={`w-8 text-center font-mono text-xs font-bold ${(v.assessment?.priority ?? 0) >= 70 ? 'text-red-300' : 'text-zinc-500'}`} title="Priority 0–100">
          {v.assessment?.priority ?? '—'}
        </span>
        <SeverityBadge level={v.severity} />
        {v.malicious && <Tag tone="red">☠ Malware</Tag>}
        {v.kev && <Tag tone="red">Exploited (KEV)</Tag>}
        <span className="font-mono text-sm text-zinc-200">
          {r.name}
          <span className="text-red-400">@{r.version}</span>
          {r.direct === false && <span className="ml-1 text-[10px] text-zinc-500">indirect</span>}
        </span>
        <span className="min-w-0 flex-1 truncate text-sm text-white">{v.title}</span>
        <span className="text-xs text-zinc-500">{timeAgo(v.published)}</span>
        <span className={`text-zinc-500 transition ${open ? 'rotate-180' : ''}`}>▾</span>
      </button>

      {open && (
        <div className="space-y-4 border-t border-white/[0.07] px-4 pb-4 pt-3 text-sm">
          <div className="flex flex-wrap gap-1.5">
            <Tag>{v.id}</Tag>
            {v.aliases.map((a) => (
              <Tag key={a}>{a}</Tag>
            ))}
          </div>
          {v.details && <p className="max-h-48 overflow-y-auto whitespace-pre-line text-zinc-400">{v.details.slice(0, 1200)}</p>}

          <Risk v={v} r={r} />

          <div className="grid gap-3 sm:grid-cols-3">
            <Info label="Installed" value={r.version} tone="red" />
            <Info label="Fixed in" value={v.fixed ?? (v.malicious ? 'Remove this version' : 'No fix yet')} tone={v.fixed ? 'green' : 'amber'} />
            <Info label="Latest release" value={r.latest ?? '—'} />
          </div>

          {cmd && (
            <div className="relative">
              <div className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">Recommended fix</div>
              <pre className="overflow-x-auto rounded-lg border border-white/[0.07] bg-black/60 p-3 pr-20 font-mono text-sm text-emerald-300">$ {cmd}</pre>
              <button
                onClick={() => {
                  navigator.clipboard.writeText(cmd)
                  setCopied(true)
                  setTimeout(() => setCopied(false), 1500)
                }}
                className="absolute bottom-2.5 right-2 rounded border border-white/10 bg-zinc-900 px-2 py-0.5 text-xs text-zinc-300 hover:text-white"
              >
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-4 text-xs">
            <a href={safeHref(v.url)} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-red-400 hover:text-red-300">
              View on OSV <Icon name="external" className="h-3 w-3" />
            </a>
            {v.references.slice(0, 3).map((u) => (
              <a key={u} href={safeHref(u)} target="_blank" rel="noreferrer noopener" className="max-w-xs truncate text-zinc-500 hover:text-white">
                {u.replace(/^https?:\/\/(www\.)?/, '')}
              </a>
            ))}
          </div>
        </div>
      )}
    </li>
  )
}


// Why this issue ranks where it does: CVSS, EPSS, KEV, exposure, money at risk, compliance
function Risk({ v, r }) {
  const a = v.assessment
  return (
    <div className="space-y-2">
      <div className="grid gap-3 sm:grid-cols-4">
        <Info label="CVSS" value={v.cvss != null ? `${v.cvss} / 10` : '—'} tone={v.cvss >= 9 ? 'red' : v.cvss >= 7 ? 'amber' : undefined} />
        <Info label="Exploit chance (EPSS, 30 days)" value={v.epss != null ? `${(v.epss * 100).toFixed(v.epss < 0.01 ? 2 : 1)}%` : '—'} tone={v.epss >= 0.1 ? 'red' : undefined} />
        <Info label="Exploited in the wild" value={v.kev ? `Yes (KEV, ${v.kev.dateAdded})` : v.malicious ? 'Malware' : 'Not known'} tone={v.kev || v.malicious ? 'red' : undefined} />
        <Info label="Money at risk" value={a?.moneyAtRisk ? moneyRange(a.moneyAtRisk) : '—'} tone={a?.moneyAtRisk ? 'red' : undefined} />
      </div>
      {a && (
        <p className="text-xs text-zinc-500">
          Priority {a.priority}: {[v.malicious ? 'malicious code' : `${v.severity} severity`, ...a.why].join(' · ')}
          {r.via ? ` · pulled in by ${r.via}` : ''}
        </p>
      )}
      {a?.compliance?.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {a.compliance.map((c) => (
            <span key={c.id} title={c.note} className="rounded-md border border-sky-400/30 bg-sky-400/5 px-2 py-0.5 text-[11px] text-sky-200">
              {c.id}
            </span>
          ))}
        </div>
      )}
    </div>
  )
}

function Info({ label, value, tone }) {
  const color = { red: 'text-red-300', green: 'text-emerald-300', amber: 'text-amber-200' }[tone] ?? 'text-zinc-100'
  return (
    <div className="rounded-lg border border-white/[0.07] bg-black/30 px-3 py-2">
      <div className="text-[10px] uppercase tracking-wider text-zinc-500">{label}</div>
      <div className={`mt-0.5 font-mono text-sm ${color}`}>{value}</div>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Early warnings: live AI scan of community news for the user's stack */
/* ------------------------------------------------------------------ */

function EarlyWarnings() {
  const ws = useWorkspace()
  const ai = useAiStatus()
  const [scanning, setScanning] = useState(false)
  const [error, setError] = useState(null)

  async function scan() {
    setScanning(true)
    setError(null)
    try {
      ws.setAlerts(await scanForEarlyWarnings(ws.packages, ws.appName))
    } catch (e) {
      setError(e.message)
    }
    setScanning(false)
  }

  if (!ws.packages.length)
    return (
      <Empty icon="⚠" title="No packages to watch yet">
        Add your packages in Package test, then scan the news for early warnings.
        <div className="mt-4">
          <Link to="../packages" className="inline-flex rounded-full bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-500">
            Go to Package test
          </Link>
        </div>
      </Empty>
    )

  const watch = (ws.alerts?.suspects ?? []).filter((s) => !s.inStack)
  return (
    <div className="space-y-6">
      {error && <div className="rounded-xl border border-amber-400/30 bg-amber-400/5 px-4 py-2.5 text-sm text-amber-200">News scan failed: {error}</div>}
      <EarlyWarningsPanel alerts={ws.alerts} ai={ai} onScan={scan} scanning={scanning} showOther title="Early warnings for your packages" />
      {watch.length > 0 && (
        <section className="rounded-2xl border border-white/[0.07] bg-zinc-900/40 p-5">
          <h2 className="mb-3 text-[11px] font-semibold uppercase tracking-[0.12em] text-zinc-400">Other packages under attack (not in your stack)</h2>
          <ul className="space-y-2">
            {watch.map((s) => (
              <li key={`${s.ecosystem}:${s.name}`} className="flex flex-wrap items-center gap-2 text-sm">
                <span className="font-mono text-zinc-200">{s.name}</span>
                {s.versions.length > 0 && <span className="font-mono text-xs text-red-300">{s.versions.join(', ')}</span>}
                <span className="min-w-0 flex-1 truncate text-zinc-400">{s.summary}</span>
                {s.sources[0] && (
                  <a href={safeHref(s.sources[0].url)} target="_blank" rel="noreferrer noopener" className="text-xs text-red-400 hover:text-red-300">
                    Source →
                  </a>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Official sources: latest GitHub-reviewed advisories                 */
/* ------------------------------------------------------------------ */

function Official() {
  const { packages } = useWorkspace()
  const [ecosystem, setEcosystem] = useState('npm')
  const [severity, setSeverity] = useState('')
  const [mineOnly, setMineOnly] = useState(false)
  const [reload, setReload] = useState(0)
  const [state, setState] = useState({ key: null, items: [], error: null })

  const key = `${ecosystem}|${severity}|${mineOnly}|${reload}`
  const loading = state.key !== key
  const mine = useMemo(() => new Set(packages.filter((p) => p.ecosystem === ecosystem).map((p) => p.name)), [packages, ecosystem])

  useEffect(() => {
    let alive = true
    const load = async () => {
      try {
        // "Only my packages": one query per package (capped to stay inside GitHub's 60 req/hour limit)
        const lists = mineOnly
          ? await Promise.all([...mine].slice(0, 15).map((name) => githubAdvisories({ ecosystem, severity: severity || undefined, affects: name, perPage: 10 })))
          : [await githubAdvisories({ ecosystem, severity: severity || undefined, perPage: 40 })]
        const items = [...new Map(lists.flat().map((a) => [a.id, a])).values()].sort((a, b) => new Date(b.published) - new Date(a.published))
        if (alive) setState({ key, items, error: null })
      } catch (e) {
        if (alive) setState({ key, items: [], error: e.message })
      }
    }
    load()
    return () => {
      alive = false
    }
  }, [key, ecosystem, severity, mineOnly, mine])

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <select value={ecosystem} onChange={(e) => setEcosystem(e.target.value)} className="rounded-full border border-white/10 bg-zinc-900 px-3 py-1.5 text-xs text-zinc-200 outline-none">
          <option value="npm">npm</option>
          <option value="pypi">PyPI</option>
        </select>
        <select value={severity} onChange={(e) => setSeverity(e.target.value)} className="rounded-full border border-white/10 bg-zinc-900 px-3 py-1.5 text-xs text-zinc-200 outline-none">
          <option value="">All severities</option>
          <option value="critical">Critical</option>
          <option value="high">High</option>
          <option value="medium">Medium</option>
          <option value="low">Low</option>
        </select>
        <label className="flex cursor-pointer items-center gap-2 px-2 text-xs text-zinc-400">
          <input type="checkbox" checked={mineOnly} onChange={(e) => setMineOnly(e.target.checked)} className="accent-red-600" />
          Only my packages
        </label>
        <Button variant="ghost" className="ml-auto !py-1.5 text-xs" onClick={() => setReload((n) => n + 1)} disabled={loading}>
          <Icon name="refresh" className="h-3.5 w-3.5" /> Refresh
        </Button>
      </div>

      {loading ? (
        <div className="flex items-center gap-3 py-16 text-sm text-zinc-400">
          <Spinner /> Loading GitHub-reviewed advisories…
        </div>
      ) : state.error ? (
        <Empty icon="!" title="Couldn't load advisories">
          {state.error}. GitHub allows 60 requests per hour without a token; try again shortly.
        </Empty>
      ) : state.items.length === 0 ? (
        <Empty icon="✓" title="No advisories">
          Nothing matches these filters.
        </Empty>
      ) : (
        <ul className="space-y-2">
          {state.items.map((a) => {
            const hits = a.packages.filter((p) => mine.has(p.name))
            return (
              <li key={a.id} className={`rounded-2xl border p-4 ${hits.length ? 'border-red-500/30 bg-red-500/[0.04]' : 'border-white/[0.07] bg-zinc-900/40'}`}>
                <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500">
                  <SeverityBadge level={a.severity} />
                  {a.malware && <Tag tone="red">☠ Malware</Tag>}
                  {a.cvss ? <span>CVSS {a.cvss}</span> : null}
                  <span>{a.id}</span>
                  {a.cve && <span>· {a.cve}</span>}
                  <span className="ml-auto">{timeAgo(a.published)}</span>
                </div>
                <a href={safeHref(a.url)} target="_blank" rel="noreferrer noopener" className="mt-1.5 block font-semibold text-white hover:text-red-300">
                  {a.title}
                </a>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {a.packages.slice(0, 4).map((p) => (
                    <span
                      key={p.name + p.range}
                      className={`rounded-md px-1.5 py-0.5 font-mono text-[11px] ${mine.has(p.name) ? 'bg-red-600 text-white' : 'border border-white/10 text-zinc-300'}`}
                    >
                      {p.name} {p.range} {p.fixed ? `→ ${p.fixed}` : '· no fix'}
                    </span>
                  ))}
                </div>
                {hits.length > 0 && <div className="mt-2 text-xs font-semibold text-red-300">You use {hits.map((h) => h.name).join(', ')} — run a package test to check your version.</div>}
              </li>
            )
          })}
        </ul>
      )}
    </>
  )
}


/* ------------------------------------------------------------------ */
/* Alert history: append-only, hash-chained log kept by the backend    */
/* ------------------------------------------------------------------ */

const KIND = {
  malware: 'Malware',
  exploited: 'Exploited (KEV)',
  vulnerability: 'Vulnerability',
  'registry-signal': 'Registry signal',
  'early-warning': 'Early warning',
  'news-confirmed': 'News + OSV',
}

function History() {
  const [state, setState] = useState({ data: null, error: null, reload: 0 })
  useEffect(() => {
    let alive = true
    getAlerts().then(
      (data) => alive && setState((s) => ({ ...s, data, error: null })),
      (e) => alive && setState((s) => ({ ...s, error: e.message })),
    )
    return () => {
      alive = false
    }
  }, [state.reload])

  if (state.error)
    return (
      <Empty icon="!" title="Couldn't load the alert history">
        {state.error}
      </Empty>
    )
  if (!state.data)
    return (
      <div className="flex items-center gap-3 py-16 text-sm text-zinc-400">
        <Spinner /> Loading alert history…
      </div>
    )
  const { alerts, integrity } = state.data
  return (
    <>
      <div
        className={`mb-4 flex flex-wrap items-center gap-3 rounded-xl border px-4 py-3 text-sm ${integrity.ok ? 'border-emerald-500/20 bg-emerald-500/5 text-emerald-200' : 'border-red-500/40 bg-red-500/10 text-red-200'}`}
      >
        {integrity.ok
          ? `✓ Integrity verified: all ${integrity.count} records are hash-chained and unchanged.`
          : `✗ Tampering detected at record ${integrity.brokenAt + 1}: ${integrity.reason}.`}
        <Button variant="ghost" className="ml-auto !py-1 text-xs" onClick={() => setState((s) => ({ ...s, reload: s.reload + 1 }))}>
          <Icon name="refresh" className="h-3.5 w-3.5" /> Refresh
        </Button>
      </div>
      {alerts.length === 0 ? (
        <Empty icon="◎" title="No alerts recorded yet">
          Alerts are recorded by the background watcher (Package test → Background watch) and by AI news scans. Each finding is stored once, with the time it was first seen.
        </Empty>
      ) : (
        <ul className="space-y-2">
          {alerts.map(({ record: a, hash }) => (
            <li key={hash} className="rounded-2xl border border-white/[0.07] bg-zinc-900/40 p-4">
              <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500">
                <SeverityBadge level={a.severity} />
                <Tag tone={a.kind === 'malware' || a.kind === 'exploited' || a.kind === 'early-warning' ? 'red' : 'default'}>{KIND[a.kind] ?? a.kind}</Tag>
                <span className="font-mono text-zinc-200">
                  {a.package}
                  {a.version ? `@${a.version}` : ''}
                </span>
                <span>· via {a.source}</span>
                <span className="ml-auto" title={new Date(a.at).toLocaleString()}>
                  first seen {timeAgo(a.at)}
                </span>
              </div>
              <div className="mt-1.5 text-sm text-white">
                {safeHref(a.url) ? (
                  <a href={safeHref(a.url)} target="_blank" rel="noreferrer noopener" className="hover:text-red-300">
                    {a.title}
                  </a>
                ) : (
                  a.title
                )}
              </div>
              {a.detail && <div className="mt-0.5 text-xs text-zinc-400">{a.detail}</div>}
              <div className="mt-1 font-mono text-[10px] text-zinc-600" title="SHA-256 over the previous record's hash + this record">
                #{hash.slice(0, 16)}
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}
