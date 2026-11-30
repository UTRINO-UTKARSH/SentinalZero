import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import ThreatDetail from '../../components/ThreatDetail'
import { Button, Card, Empty, Icon, PageHeader, SeverityBadge, Spinner, Stat, Tag, Verdict } from '../../components/ui'
import { getThreats } from '../../lib/api'
import { inrRange, timeAgo } from '../../lib/format'
import { bySeverity, pkgKey } from '../../lib/packages'
import { githubAdvisories } from '../../lib/sources'
import { useWorkspace } from '../../lib/workspace'

const TABS = [
  { id: 'mine', label: 'Your packages' },
  { id: 'early', label: 'Early warnings' },
  { id: 'official', label: 'Official sources' },
]

export default function Reports() {
  const [tab, setTab] = useState('mine')
  return (
    <>
      <PageHeader
        title="Vulnerability reports"
        subtitle="Issues affecting the packages you use, SentinalZero's evidence-backed early warnings, and the latest advisories from official sources."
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
      {tab === 'mine' && <MyPackages />}
      {tab === 'early' && <EarlyWarnings />}
      {tab === 'official' && <Official />}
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

function MyPackages() {
  const { scan } = useWorkspace()
  const [sev, setSev] = useState('all')
  const [openId, setOpenId] = useState(null)

  const rows = useMemo(
    () => (scan?.results ?? []).flatMap((r) => r.vulns.map((v) => ({ r, v, key: `${pkgKey(r)}|${v.id}` }))).sort((a, b) => bySeverity(a.v, b.v)),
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
        <Stat label="Open issues" value={rows.length} tone={rows.length ? 'danger' : 'safe'} sub={`from test ${timeAgo(scan.at)}`} />
        <Stat label="Critical" value={count('critical')} tone={count('critical') ? 'danger' : 'default'} />
        <Stat label="High" value={count('high')} tone={count('high') ? 'warn' : 'default'} />
        <Stat label="Affected packages" value={new Set(rows.map((x) => x.r.name)).size} sub={`of ${scan.results.length} tested`} />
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
        <SeverityBadge level={v.severity} />
        {v.malicious && <Tag tone="red">☠ Malware</Tag>}
        <span className="font-mono text-sm text-zinc-200">
          {r.name}
          <span className="text-red-400">@{r.version}</span>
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
            <a href={v.url} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-red-400 hover:text-red-300">
              View on OSV <Icon name="external" className="h-3 w-3" />
            </a>
            {v.references.slice(0, 3).map((u) => (
              <a key={u} href={u} target="_blank" rel="noreferrer noopener" className="max-w-xs truncate text-zinc-500 hover:text-white">
                {u.replace(/^https?:\/\/(www\.)?/, '')}
              </a>
            ))}
          </div>
        </div>
      )}
    </li>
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
/* Early warnings: SentinalZero's agent investigations (demo scenario) */
/* ------------------------------------------------------------------ */

function EarlyWarnings() {
  const { packages } = useWorkspace()
  const [threats, setThreats] = useState([])
  const [selectedId, setSelectedId] = useState(null)

  useEffect(() => {
    const deps = Object.fromEntries(packages.filter((p) => p.version).map((p) => [p.name, p.version]))
    getThreats(deps).then(setThreats)
  }, [packages])

  const selected = threats.find((t) => t.id === selectedId) ?? threats[0]

  return (
    <>
      <div className="mb-6 rounded-xl border border-sky-500/20 bg-sky-500/5 px-4 py-2.5 text-sm text-sky-200">
        Demo investigations: the agents' replay of the Sept 2025 chalk/debug hijack and other cases. Money-at-risk and timing are illustrative.
      </div>
      <div className="grid gap-6 xl:grid-cols-[360px_minmax(0,1fr)]">
        <Card title="Investigations" pad={false}>
          <ul className="divide-y divide-white/[0.05]">
            {threats.map((t) => (
              <li key={t.id}>
                <button
                  onClick={() => setSelectedId(t.id)}
                  className={`w-full p-4 text-left transition ${selected?.id === t.id ? 'bg-red-600/10' : 'hover:bg-white/[0.03]'} ${t.exposed ? '' : 'opacity-50'}`}
                >
                  <div className="flex items-center gap-2">
                    <SeverityBadge level={t.severity} />
                    <span className="ml-auto text-sm font-semibold text-zinc-200">{inrRange(t.moneyAtRisk)}</span>
                  </div>
                  <div className="mt-1.5 text-sm font-medium text-white">{t.title}</div>
                  <div className="mt-1 flex items-center justify-between text-xs text-zinc-500">
                    <span>{t.exposed ? `In ${t.service}` : 'Not in your stack'}</span>
                    <Verdict value={t.verdict} />
                  </div>
                </button>
              </li>
            ))}
          </ul>
        </Card>
        <ThreatDetail threat={selected} />
      </div>
    </>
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
                <a href={a.url} target="_blank" rel="noreferrer noopener" className="mt-1.5 block font-semibold text-white hover:text-red-300">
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
