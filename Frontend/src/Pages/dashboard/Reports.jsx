import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import EarlyWarningsPanel from '../../components/EarlyWarnings'
import { Button, Card, Empty, Icon, PageHeader, SeverityBadge, Spinner, Stat, Tag } from '../../components/ui'
import { ALERT_STATUSES, scanForEarlyWarnings, useAiStatus } from '../../lib/ai'
import { moneyRange, safeHref, timeAgo } from '../../lib/format'
import { resultKey } from '../../lib/packages'
import { aiReport, aiVuln, buildReport, download, ECOSYSTEM_NAME, reportMarkdown, riskLabel, SEVERITY_LABEL, SEVERITY_ORDER } from '../../lib/report'
import { githubAdvisories } from '../../lib/sources'
import { getAlerts, getFixReport, getFixReports } from '../../lib/watch'
import Markdown from '../../components/Markdown'
import { useWorkspace } from '../../lib/workspace'

const TABS = [
  { id: 'overview', label: 'Analytics' },
  { id: 'packages', label: 'Package analysis' },
  { id: 'fixes', label: 'Code fixes' },
  { id: 'early', label: 'Early warnings' },
  { id: 'official', label: 'Official sources' },
  { id: 'history', label: 'Alert history' },
]

export default function Reports() {
  // tab + open package live in the URL (?tab=packages&pkg=…), so a view can be linked or reloaded
  const [params, setParams] = useSearchParams()
  const tab = TABS.some((t) => t.id === params.get('tab')) ? params.get('tab') : 'overview'
  const focus = params.get('pkg')
  const setTab = (id) => setParams(id === 'overview' ? {} : { tab: id }, { replace: true })
  const openPackage = (key) => setParams({ tab: 'packages', pkg: key })
  return (
    <>
      <PageHeader
        title="Vulnerability reports"
        subtitle="Analytics for your last package test: what is vulnerable, which version and code carry the flaw, which patch fixes it, and what to do first."
      />
      <div className="-mx-4 mb-6 overflow-x-auto px-4 sm:mx-0 sm:px-0">
        <div className="flex w-max gap-1 rounded-full border border-white/[0.07] bg-zinc-900/60 p-1">
          {TABS.map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`whitespace-nowrap rounded-full px-3 py-2 text-xs font-medium transition sm:px-4 sm:text-sm ${
                tab === t.id ? 'bg-red-600 text-white shadow-lg shadow-red-600/20' : 'text-zinc-400 hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>
      {tab === 'overview' && <Overview onOpen={openPackage} />}
      {tab === 'packages' && <PackageAnalysis focus={focus} />}
      {tab === 'fixes' && <FixReports />}
      {tab === 'early' && <EarlyWarnings />}
      {tab === 'official' && <Official />}
      {tab === 'history' && <History />}
    </>
  )
}

function NoScan() {
  return (
    <Empty icon="⛨" title="No package test yet">
      Run a package test first. This page then shows the full analysis: vulnerable versions, flaw types, patches and the fix plan.
      <div className="mt-4">
        <Link to="../packages" className="inline-flex rounded-full bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-500">
          Go to Package test
        </Link>
      </div>
    </Empty>
  )
}

/* ================================================================== */
/* Analytics                                                           */
/* ================================================================== */

function Overview({ onOpen }) {
  const ws = useWorkspace()
  const { scan } = ws
  const report = useMemo(() => buildReport(scan), [scan])
  const [ai, setAi] = useState(null)
  if (!scan) return <NoScan />

  const sev = report.severity
  const money = scan.summary?.moneyAtRisk
  const capped = money && money.low >= money.cappedAt
  const s = scan.summary ?? {}

  return (
    <div className="space-y-6">
      {/* context + exports */}
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-white/[0.07] bg-zinc-900/40 px-4 py-3 text-xs text-zinc-400">
        <span className="font-semibold text-white">{ws.appName}</span>
        <span>tested {timeAgo(scan.at)}</span>
        <span>
          {s.total ?? report.results.length} packages · {s.direct ?? '—'} direct · {s.indirect ?? '—'} indirect
        </span>
        <div className="ml-auto flex gap-2">
          <Button variant="ghost" className="!py-1 text-xs" onClick={() => download(`sentinalzero-report-${ws.appName.replace(/\W+/g, '-')}.md`, reportMarkdown(report, ws, scan, ai))}>
            ⤓ Report (.md)
          </Button>
          <Button variant="ghost" className="!py-1 text-xs" onClick={() => download(`sentinalzero-scan-${ws.appName.replace(/\W+/g, '-')}.json`, JSON.stringify(scan, null, 2), 'application/json')}>
            ⤓ Data (.json)
          </Button>
        </div>
      </div>

      {report.stale && (
        <div className="rounded-xl border border-amber-400/30 bg-amber-400/5 px-4 py-2.5 text-sm text-amber-200">
          This result was made by an older version. <Link to="../packages" className="underline">Run the test again</Link> to get fix versions per release line, patches and flaw types.
        </div>
      )}

      {/* KPIs */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Stat label="Risk score" value={`${report.riskScore}/100`} tone={report.riskScore >= 60 ? 'danger' : report.riskScore >= 30 ? 'warn' : 'safe'} sub={`${riskLabel(report.riskScore)} · highest package priority`} />
        <Stat label="Vulnerable packages" value={`${report.affected.length}/${report.results.length}`} tone={report.affected.length ? 'danger' : 'safe'} sub={`${report.exposure.indirect} indirect · ${report.exposure.dev} dev`} />
        <Stat label="Issues" value={report.issues.length} tone={sev.critical ? 'danger' : sev.high ? 'warn' : 'default'} sub={`${sev.critical} critical · ${sev.high} high`} />
        <Stat label="Exploited now" value={scan.summary?.kevUnknown ? (report.exploited ? `≥ ${report.exploited}` : '?') : report.exploited} tone={report.exploited ? 'danger' : scan.summary?.kevUnknown ? 'warn' : 'safe'} sub={scan.summary?.kevUnknown ? 'CISA KEV unreachable' : 'malware + CISA KEV'} />
        <Stat label="Fixable by upgrade" value={`${report.fixCoverage}%`} tone={report.fixCoverage >= 90 ? 'safe' : 'warn'} sub={`${report.fix.none} package(s) with no fix yet`} />
        <Stat
          label="Money at risk"
          value={money ? (capped ? `up to ${moneyRange({ ...money, low: money.cappedAt, high: money.cappedAt }).split(' – ')[0]}` : moneyRange(money)) : '—'}
          tone={money?.high ? 'danger' : 'default'}
          sub={money ? (capped ? 'your entire value at risk' : 'estimate from your profile') : 'set your app profile'}
        />
      </div>

      <AiAnalysis report={report} ai={ai} setAi={setAi} scanAt={scan.at} />

      {report.affected.length === 0 ? (
        <Empty icon="✓" title="No known issues">
          Every tested package came back clean from OSV.
        </Empty>
      ) : (
        <>
          <div className="grid gap-6 lg:grid-cols-2 [&>*]:min-w-0">
            <Card title="Issues by severity">
              <BarList
                items={SEVERITY_ORDER.map((k) => ({ label: SEVERITY_LABEL[k], value: sev[k], tone: k }))}
                total={report.issues.length}
                note={sev.unknown ? `"Not rated": the source database gives no severity (common for Go advisories).` : null}
              />
            </Card>
            <Card title="Flaw types (CWE)">
              <BarList items={report.categories.slice(0, 8)} total={report.issues.length} unit="issues" />
            </Card>
            <Card title="Riskiest packages">
              <BarList
                items={report.affected.slice(0, 8).map((r) => ({
                  label: `${r.name}@${r.version}`,
                  value: r.priority,
                  sub: r.analysis?.safeVersion ? `→ ${r.analysis.safeVersion}` : r.vulns.some((v) => v.malicious) ? 'remove' : 'no fix',
                  onClick: () => onOpen(resultKey(r)),
                  tone: r.priority >= 70 ? 'critical' : r.priority >= 40 ? 'high' : 'medium',
                }))}
                max={100}
                unit="priority"
                mono
              />
            </Card>
            <Card title="Where the risk comes from">
              <div className="space-y-5">
                <BarList
                  items={[
                    { label: 'Direct dependencies', value: report.exposure.direct },
                    { label: 'Indirect (pulled in)', value: report.exposure.indirect },
                    { label: 'Dev / build only', value: report.exposure.dev },
                  ]}
                  total={report.affected.length}
                  unit="packages"
                />
                {report.ecosystems.length > 1 && <BarList items={report.ecosystems} total={report.affected.length} unit="packages" />}
                <BarList
                  items={[
                    { label: 'Fixed by one upgrade', value: report.fix.upgrade, tone: 'low' },
                    { label: 'Partly fixable', value: report.fix.partial, tone: 'medium' },
                    { label: 'No fix yet / remove', value: report.fix.none, tone: 'critical' },
                  ]}
                  total={report.affected.length}
                  unit="packages"
                />
              </div>
            </Card>
          </div>

          <FixPlan report={report} onOpen={onOpen} />
        </>
      )}
    </div>
  )
}

const TONE_BAR = { critical: 'bg-red-500', high: 'bg-orange-400', medium: 'bg-amber-300', low: 'bg-emerald-400', unknown: 'bg-zinc-500' }

// Horizontal bar list: every bar carries its label and value (identity never by colour alone)
function BarList({ items, total, max, unit = '', note, mono = false }) {
  const top = max ?? Math.max(1, ...items.map((i) => i.value))
  return (
    <div>
      <ul className="space-y-2.5">
        {items.map((i) => {
          const pct = total ? Math.round((i.value / total) * 100) : null
          const Row = i.onClick ? 'button' : 'div'
          return (
            <li key={i.label}>
              <Row
                onClick={i.onClick}
                title={`${i.label}: ${i.value}${unit ? ` ${unit}` : ''}${pct != null ? ` (${pct}%)` : ''}`}
                className={`group block w-full text-left ${i.onClick ? 'cursor-pointer' : ''}`}
              >
                <div className="mb-1 flex items-baseline justify-between gap-3 text-xs">
                  <span className={`min-w-0 truncate text-zinc-300 group-hover:text-white ${mono ? 'font-mono' : ''}`}>{i.label}</span>
                  <span className="shrink-0 tabular-nums text-zinc-400">
                    {i.sub && <span className="mr-2 font-mono text-emerald-300/90">{i.sub}</span>}
                    <span className="font-semibold text-zinc-100">{i.value}</span>
                    {pct != null && <span className="ml-1 text-zinc-500">· {pct}%</span>}
                  </span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-white/[0.05]">
                  <div className={`h-full rounded-full transition-all group-hover:brightness-125 ${TONE_BAR[i.tone] ?? 'bg-red-500/80'}`} style={{ width: `${(i.value / top) * 100}%` }} />
                </div>
              </Row>
            </li>
          )
        })}
      </ul>
      {note && <p className="mt-3 text-[11px] text-zinc-500">{note}</p>}
    </div>
  )
}

function FixPlan({ report, onOpen }) {
  return (
    <Card title={`Fix plan · ${report.affected.length} packages`} pad={false}>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] text-left text-sm">
          <thead className="text-[11px] uppercase tracking-wider text-zinc-500">
            <tr className="border-b border-white/[0.07]">
              <th className="px-5 py-3 font-semibold">Priority</th>
              <th className="px-3 py-3 font-semibold">Package</th>
              <th className="px-3 py-3 font-semibold">Installed → safe</th>
              <th className="px-3 py-3 font-semibold">Issues</th>
              <th className="px-3 py-3 font-semibold">How to fix</th>
            </tr>
          </thead>
          <tbody>
            {report.affected.map((r) => {
              const a = r.analysis
              const mal = r.vulns.some((v) => v.malicious)
              return (
                <tr key={resultKey(r)} className="border-b border-white/[0.04] align-top last:border-0 hover:bg-white/[0.02]">
                  <td className={`px-5 py-3 font-mono text-xs font-bold ${r.priority >= 70 ? 'text-red-300' : r.priority >= 40 ? 'text-amber-200' : 'text-zinc-400'}`}>{r.priority}</td>
                  <td className="px-3 py-3">
                    <button onClick={() => onOpen(resultKey(r))} className="text-left font-mono text-white hover:text-red-300">
                      {r.name}
                    </button>
                    <div className="text-[11px] text-zinc-500">
                      {ECOSYSTEM_NAME[r.ecosystem] ?? r.ecosystem}
                      {r.direct === false ? ` · via ${r.via ?? 'a dependency'}` : r.dev ? ' · dev' : ' · direct'}
                      {mal && <span className="ml-1 text-red-300">· ☠ malware</span>}
                      {r.vulns.some((v) => v.kev) && <span className="ml-1 text-red-300">· KEV</span>}
                    </div>
                  </td>
                  <td className="whitespace-nowrap px-3 py-3 font-mono text-xs">
                    <span className="text-red-300">{r.version}</span>
                    <span className="text-zinc-500"> → </span>
                    <span className={a?.safeVersion ? 'text-emerald-300' : 'text-amber-200'}>{a?.safeVersion ?? (mal ? 'remove' : 'no fix')}</span>
                  </td>
                  <td className="px-3 py-3 text-xs text-zinc-300">
                    {r.vulns.length}
                    {a && !a.fixesAll && a.unfixed > 0 && <div className="text-[10px] text-amber-200">{a.unfixed} without fix</div>}
                  </td>
                  <td className="max-w-md px-3 py-3 text-xs">
                    <div className="text-zinc-200">{a?.remedy?.title ?? '—'}</div>
                    {a?.remedy?.command && <CopyLine text={a.remedy.command} />}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </Card>
  )
}

function CopyLine({ text }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="mt-1 flex items-center gap-2">
      <code className="min-w-0 flex-1 truncate rounded bg-black/50 px-2 py-1 font-mono text-[11px] text-emerald-300" title={text}>
        {text}
      </code>
      <button
        onClick={() => {
          navigator.clipboard.writeText(text)
          setCopied(true)
          setTimeout(() => setCopied(false), 1500)
        }}
        className="shrink-0 rounded border border-white/10 px-1.5 py-0.5 text-[10px] text-zinc-400 hover:text-white"
      >
        {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  )
}

/* ---------- AI analysis (Groq) ---------- */

const RISK_TONE = { critical: 'border-red-500/40 bg-red-500/10 text-red-200', high: 'border-orange-400/40 bg-orange-400/10 text-orange-200', medium: 'border-amber-300/30 bg-amber-300/5 text-amber-100', low: 'border-emerald-400/30 bg-emerald-400/5 text-emerald-200' }

function AiAnalysis({ report, ai, setAi, scanAt }) {
  const status = useAiStatus()
  const ws = useWorkspace()
  const [state, setState] = useState({ busy: false, error: null })
  const cacheKey = `sz.ai-report.${scanAt}`

  // reuse an analysis already made for this exact test (saves Groq tokens)
  useEffect(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(cacheKey))
      setAi(saved ?? null)
    } catch {
      setAi(null)
    }
  }, [cacheKey, setAi])

  async function run() {
    setState({ busy: true, error: null })
    try {
      const r = await aiReport(report, ws)
      setAi(r)
      sessionStorage.setItem(cacheKey, JSON.stringify(r))
      setState({ busy: false, error: null })
    } catch (e) {
      setState({ busy: false, error: e.message })
    }
  }

  return (
    <section className="sz-panel bg-gradient-to-br from-red-950/40 to-zinc-900/50">
      <header className="flex flex-wrap items-center gap-3 border-b border-white/[0.07] px-5 py-3.5">
        <h2 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-zinc-400">
          <span className="mr-1.5 text-red-400">✦</span>AI analysis
        </h2>
        {ai?.model && <span className="text-[11px] text-zinc-500">Groq · {ai.model}</span>}
        <Button variant="ghost" className="ml-auto !py-1.5 text-xs" onClick={run} disabled={state.busy || !status?.configured || !report.affected.length}>
          {state.busy ? <Spinner className="h-3 w-3" /> : '✦'} {state.busy ? 'Analysing…' : ai ? 'Analyse again' : 'Explain this report with AI'}
        </Button>
      </header>
      <div className="p-5 text-sm">
        {status && !status.configured ? (
          <p className="text-zinc-500">AI is off on the server (no GROQ_API_KEY), so only the analytics below are shown.</p>
        ) : state.error ? (
          <p className="text-amber-200">AI analysis failed: {state.error}</p>
        ) : !ai ? (
          <p className="text-zinc-400">
            Get a plain-language summary for your team: what matters most in this test, what an attacker could do, and the order to fix things in. Uses one Groq call (~500 tokens).
          </p>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-3">
              {ai.risk_level && <span className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold uppercase ${RISK_TONE[ai.risk_level]}`}>{ai.risk_level} risk</span>}
              {ai.headline && <span className="font-semibold text-white">{ai.headline}</span>}
            </div>
            {ai.summary && <p className="leading-relaxed text-zinc-300">{ai.summary}</p>}
            {ai.actions?.length > 0 && (
              <div>
                <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">Do this first</div>
                <ol className="space-y-1.5">
                  {ai.actions.map((a, i) => (
                    <li key={a.package + i} className="flex gap-2">
                      <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-red-600 text-[10px] font-bold text-white">{i + 1}</span>
                      <span>
                        <span className="font-mono text-white">{a.package}</span> <span className="text-zinc-300">— {a.action}</span>
                      </span>
                    </li>
                  ))}
                </ol>
              </div>
            )}
            {ai.explanations?.length > 0 && (
              <div className="grid gap-2 sm:grid-cols-2">
                {ai.explanations.map((e) => (
                  <div key={e.package} className="rounded-lg border border-white/[0.07] bg-black/30 px-3 py-2 text-xs">
                    <div className="font-mono text-zinc-200">{e.package}</div>
                    <div className="mt-0.5 text-zinc-400">{e.why}</div>
                  </div>
                ))}
              </div>
            )}
            <p className="text-[11px] text-zinc-600">
              Written by AI from this test&apos;s facts. Any package or version not in the test is removed automatically; fix versions and severities come from OSV, never from the AI.
            </p>
          </div>
        )}
      </div>
    </section>
  )
}

/* ================================================================== */
/* Package analysis: one card per vulnerable package                   */
/* ================================================================== */

function PackageAnalysis({ focus }) {
  const { scan } = useWorkspace()
  const report = useMemo(() => buildReport(scan), [scan])
  const [q, setQ] = useState('')
  const [sev, setSev] = useState('all')
  const [exploitedOnly, setExploitedOnly] = useState(false)
  const [open, setOpen] = useState(focus)

  if (!scan) return <NoScan />
  const list = report.affected.filter(
    (r) =>
      (!q || `${r.name} ${r.vulns.map((v) => `${v.id} ${v.aliases.join(' ')} ${v.title}`).join(' ')}`.toLowerCase().includes(q.toLowerCase())) &&
      (sev === 'all' || r.vulns.some((v) => v.severity === sev)) &&
      (!exploitedOnly || r.vulns.some((v) => v.kev || v.malicious)),
  )

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search package, CVE, GHSA or text…"
          className="w-full rounded-full border border-white/10 bg-black/40 px-4 py-2 text-sm text-white outline-none placeholder:text-zinc-600 focus:border-red-500/50 sm:w-72"
        />
        <div className="flex flex-wrap gap-1.5">
          {['all', ...SEVERITY_ORDER].map((s) => (
            <button
              key={s}
              onClick={() => setSev(s)}
              className={`rounded-full px-3 py-1.5 text-xs font-medium transition ${sev === s ? 'bg-white text-black' : 'bg-white/[0.04] text-zinc-400 hover:text-white'}`}
            >
              {s === 'all' ? 'All' : SEVERITY_LABEL[s]}
            </button>
          ))}
        </div>
        <label className="flex cursor-pointer items-center gap-2 text-xs text-zinc-400">
          <input type="checkbox" checked={exploitedOnly} onChange={(e) => setExploitedOnly(e.target.checked)} className="accent-red-600" />
          Exploited only
        </label>
        <span className="text-xs text-zinc-500 sm:ml-auto">
          {list.length} of {report.affected.length} packages
        </span>
      </div>

      {list.length === 0 ? (
        <Empty icon="✓" title={report.affected.length ? 'Nothing matches' : 'No known issues'}>
          {report.affected.length ? 'Change the filters.' : 'Every tested package came back clean from OSV.'}
        </Empty>
      ) : (
        <ul className="space-y-3">
          {list.map((r) => (
            <PackageCard key={resultKey(r)} r={r} open={open === resultKey(r)} onToggle={() => setOpen(open === resultKey(r) ? null : resultKey(r))} />
          ))}
        </ul>
      )}
    </div>
  )
}

function PackageCard({ r, open, onToggle }) {
  const a = r.analysis
  const mal = r.vulns.some((v) => v.malicious)
  const counts = a?.counts ?? {}
  return (
    <li className={`sz-panel sz-reveal border transition ${open ? 'border-white/15 bg-zinc-900/80' : 'border-white/[0.07] bg-zinc-900/40 hover:border-white/15'}`}>
      <button onClick={onToggle} className="flex w-full flex-wrap items-center gap-x-3 gap-y-2 p-4 text-left">
        <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl font-mono text-sm font-bold ${r.priority >= 70 ? 'bg-red-600/20 text-red-300' : r.priority >= 40 ? 'bg-amber-400/10 text-amber-200' : 'bg-white/5 text-zinc-400'}`} title="Priority 0–100">
          {r.priority}
        </span>
        <span className="min-w-0 flex-1 basis-[calc(100%-3.25rem)] sm:basis-0">
          <span className="block truncate font-mono text-sm font-semibold text-white">
            {r.name}
            <span className="text-red-300">@{r.version}</span>
          </span>
          <span className="block text-[11px] text-zinc-500">
            {ECOSYSTEM_NAME[r.ecosystem] ?? r.ecosystem} · {r.direct === false ? `indirect, pulled in by ${r.via ?? 'a dependency'}` : r.dev ? 'dev dependency' : 'direct dependency'}
          </span>
        </span>
        <span className="flex flex-wrap items-center gap-1.5">
          {mal && <Tag tone="red">☠ Malware</Tag>}
          {r.vulns.some((v) => v.kev) && <Tag tone="red">Exploited (KEV)</Tag>}
          {SEVERITY_ORDER.filter((s) => counts[s]).map((s) => (
            <span key={s} className="rounded-md bg-white/[0.05] px-1.5 py-0.5 text-[11px] text-zinc-300">
              {counts[s]} {SEVERITY_LABEL[s].toLowerCase()}
            </span>
          ))}
        </span>
        <span className="font-mono text-xs">
          <span className="text-zinc-500">safe: </span>
          <span className={a?.safeVersion ? 'text-emerald-300' : 'text-amber-200'}>{a?.safeVersion ?? (mal ? 'remove' : 'no fix')}</span>
        </span>
        <span className={`text-zinc-500 transition ${open ? 'rotate-180' : ''}`}>▾</span>
      </button>

      {open && (
        <div className="space-y-5 border-t border-white/[0.07] px-4 pb-5 pt-4 text-sm">
          {a && <Checklist r={r} a={a} />}

          {a?.flaws?.length > 0 && (
            <Section title="What kind of flaws">
              <div className="flex flex-wrap gap-1.5">
                {a.flaws.map((f) => (
                  <span key={f.id} className="rounded-md border border-white/10 bg-white/[0.03] px-2 py-1 text-xs text-zinc-200" title={`${f.id} · ${f.category}`}>
                    {f.name} <span className="text-zinc-500">· {f.id}</span>
                    {f.count > 1 && <span className="ml-1 text-zinc-400">×{f.count}</span>}
                  </span>
                ))}
              </div>
            </Section>
          )}

          {(a?.code?.length > 0 || a?.patches?.length > 0) && (
            <div className="grid gap-4 lg:grid-cols-2">
              {a.code.length > 0 && (
                <Section title="Where the flaw is in the code">
                  <ul className="space-y-1.5">
                    {a.code.map((c) => (
                      <li key={c.module} className="rounded-lg bg-black/40 px-3 py-2 font-mono text-xs">
                        <div className="text-zinc-300">{c.module}</div>
                        {c.symbols.length > 0 && <div className="mt-0.5 break-words text-red-300/90">{c.symbols.join(', ')}</div>}
                      </li>
                    ))}
                  </ul>
                </Section>
              )}
              {a.patches.length > 0 && (
                <Section title="The patch (fix commits)">
                  <ul className="space-y-1">
                    {a.patches.map((u) => (
                      <li key={u}>
                        <a href={safeHref(u)} target="_blank" rel="noreferrer noopener" className="break-all font-mono text-xs text-emerald-300/90 hover:text-emerald-200">
                          {u.replace(/^https:\/\/(www\.)?/, '')}
                        </a>
                      </li>
                    ))}
                  </ul>
                </Section>
              )}
            </div>
          )}

          <Section title={`Vulnerabilities · ${r.vulns.length}`}>
            <ul className="space-y-2">
              {r.vulns.map((v) => (
                <IssueRow key={v.id} v={v} r={r} />
              ))}
            </ul>
          </Section>
        </div>
      )}
    </li>
  )
}

function Section({ title, children }) {
  return (
    <div>
      <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">{title}</div>
      {children}
    </div>
  )
}

// The developer's to-do list for one package: (malware: incident steps) → check → fix → verify
function Checklist({ r, a }) {
  const d = a.dev
  return (
    <div className="space-y-4">
      {d?.incident && (
        <div className="rounded-xl border border-red-500/40 bg-red-500/[0.08] p-4">
          <div className="mb-2 font-semibold text-red-200">☠ This version is malware — treat it as an incident</div>
          <ol className="list-decimal space-y-1.5 pl-5 text-xs leading-relaxed text-red-100/90">
            {d.incident.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ol>
        </div>
      )}

      <Step n={1} title="Check how it gets into your app">
        {d?.chain?.length > 1 && (
          <div className="mb-2 flex flex-wrap items-center gap-1 font-mono text-xs">
            <span className="text-zinc-500">your app</span>
            {d.chain.map((p, i) => (
              <span key={p + i} className="flex items-center gap-1">
                <span className="text-zinc-600">›</span>
                <span className={i === d.chain.length - 1 ? 'rounded bg-red-500/15 px-1.5 text-red-200' : 'text-zinc-300'}>{p}</span>
              </span>
            ))}
          </div>
        )}
        {(d?.checks ?? []).map((c) => (
          <div key={c.command} className="mb-2">
            <div className="text-xs text-zinc-400">{c.label}</div>
            <CopyLine text={c.command} />
          </div>
        ))}
        {!d?.checks?.length && <p className="text-xs text-zinc-500">Re-run the package test to get the check commands.</p>}
        <p className="text-[11px] text-zinc-600">Search commands use ripgrep (rg); run them from your project root. Open a vulnerability below and use “Explain for developers” for issue-specific checks.</p>
      </Step>

      <Step n={2} title="Fix it">
        <Verdict r={r} a={a} />
        {d?.upgrade && (
          <p className={`mt-2 text-xs ${d.upgrade.breaking ? 'text-amber-200' : 'text-zinc-400'}`}>
            {d.upgrade.breaking ? '⚠ ' : ''}
            {d.upgrade.note}
          </p>
        )}
        {d?.links?.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
            {d.links.map((l) => (
              <a key={l.url} href={safeHref(l.url)} target="_blank" rel="noreferrer noopener" className="text-sky-300/90 hover:text-sky-200">
                {l.label} ↗
              </a>
            ))}
          </div>
        )}
      </Step>

      {d?.verify && (
        <Step n={3} title="Verify the fix">
          <div className="text-xs text-zinc-400">{d.verify.label}</div>
          <CopyLine text={d.verify.command} />
          <p className="mt-1 text-[11px] text-zinc-600">Then run the SentinalZero package test again with your updated lockfile.</p>
        </Step>
      )}
    </div>
  )
}

function Step({ n, title, children }) {
  return (
    <div className="flex gap-3">
      <span className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full border border-white/15 text-xs font-bold text-zinc-300">{n}</span>
      <div className="min-w-0 flex-1">
        <div className="mb-1.5 font-semibold text-white">{title}</div>
        {children}
      </div>
    </div>
  )
}

function Verdict({ r, a }) {
  const ok = a.safeVersion && a.fixesAll
  return (
    <div className={`rounded-xl border p-4 ${a.remedy.kind === 'remove' || !a.safeVersion ? 'border-red-500/30 bg-red-500/[0.06]' : 'border-emerald-500/20 bg-emerald-500/[0.04]'}`}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="font-semibold text-white">{a.remedy.title}</span>
        <span className="text-xs text-zinc-400">
          {ok ? `fixes all ${r.vulns.length} issue${r.vulns.length === 1 ? '' : 's'}` : a.safeVersion ? `fixes ${a.fixable} of ${r.vulns.length}; ${a.unfixed} have no fix yet` : ''}
        </span>
      </div>
      {a.remedy.command && <CopyLine text={a.remedy.command} />}
      {a.remedy.snippet && <pre className="mt-2 overflow-x-auto rounded-lg bg-black/60 p-3 font-mono text-[11px] leading-relaxed text-emerald-300/90">{a.remedy.snippet}</pre>}
      {a.remedy.note && <p className="mt-2 text-xs text-zinc-400">{a.remedy.note}</p>}
    </div>
  )
}

function IssueRow({ v, r }) {
  const [open, setOpen] = useState(false)
  const as = v.assessment
  return (
    <li className="rounded-xl border border-white/[0.06] bg-black/20">
      <button onClick={() => setOpen(!open)} className="flex w-full flex-wrap items-center gap-2 px-3 py-2.5 text-left">
        <SeverityBadge level={v.severity} />
        {v.kev && <Tag tone="red">KEV</Tag>}
        <span className="font-mono text-xs text-zinc-400">{v.id}</span>
        <span className="order-last min-w-0 basis-full text-sm text-zinc-100 sm:order-none sm:flex-1 sm:basis-0 sm:truncate" title={v.title}>
          {v.title}
        </span>
        <span className="ml-auto font-mono text-[11px] text-zinc-500 sm:ml-0">{v.fixed ? `fixed in ${v.fixed}` : v.malicious ? (r.analysis?.safeVersion ? `clean: ${r.analysis.safeVersion}` : 'remove') : 'no fix'}</span>
      </button>
      {open && (
        <div className="space-y-3 border-t border-white/[0.06] px-3 pb-3 pt-3">
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
            <Info label="Your version" value={r.version} tone="red" />
            <Info label="Affected versions" value={v.affectedRange ?? (v.malicious ? 'this release' : 'see advisory')} />
            <Info label="Fixed in (your line)" value={v.fixed ?? (v.malicious ? (r.analysis?.safeVersion ? `clean release: ${r.analysis.safeVersion}` : 'remove this version') : 'no fix yet')} tone={v.fixed ? 'green' : 'amber'} />
            <Info label="CVSS" value={v.cvss != null ? `${v.cvss} / 10` : '—'} tone={v.cvss >= 9 ? 'red' : v.cvss >= 7 ? 'amber' : undefined} />
            <Info label="Exploit chance (EPSS)" value={v.epss != null ? `${(v.epss * 100).toFixed(v.epss < 0.01 ? 2 : 1)}%` : '—'} />
            <Info label="Exploited in the wild" value={v.kev ? `Yes · KEV ${v.kev.dateAdded}` : v.malicious ? 'Malware' : 'Not known'} tone={v.kev || v.malicious ? 'red' : undefined} />
            <Info label="Money at risk" value={as?.moneyAtRisk ? moneyRange(as.moneyAtRisk) : '—'} />
            <Info label="Published" value={v.published ? new Date(v.published).toISOString().slice(0, 10) : '—'} />
          </div>
          {v.flaws?.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {v.flaws.map((f) => (
                <span key={f.id} className="rounded-md bg-white/[0.05] px-2 py-0.5 text-[11px] text-zinc-300">
                  {f.name} · {f.id}
                </span>
              ))}
            </div>
          )}
          <DevBrief v={v} r={r} />
          {v.details && (
            <details className="text-xs">
              <summary className="cursor-pointer text-zinc-500 hover:text-zinc-300">Full advisory text</summary>
              <p className="mt-2 max-h-64 overflow-y-auto whitespace-pre-line leading-relaxed text-zinc-400">{v.details.slice(0, 2000)}</p>
            </details>
          )}
          {v.code?.length > 0 && (
            <div className="text-xs">
              <span className="text-zinc-500">Vulnerable code: </span>
              {v.code.map((c) => (
                <span key={c.module} className="mr-2 font-mono text-red-300/90">
                  {c.module}
                  {c.symbols.length ? ` → ${c.symbols.slice(0, 6).join(', ')}` : ''}
                </span>
              ))}
            </div>
          )}
          {as && (
            <p className="text-xs text-zinc-500">
              Priority {as.priority}: {[v.malicious ? 'malicious code' : `${SEVERITY_LABEL[v.severity] ?? v.severity} severity`, ...as.why].join(' · ')}
            </p>
          )}
          {as?.compliance?.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {as.compliance.map((c) => (
                <span key={c.id} title={c.note} className="rounded-md border border-sky-400/30 bg-sky-400/5 px-2 py-0.5 text-[11px] text-sky-200">
                  {c.id}
                </span>
              ))}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
            <a href={safeHref(v.url)} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-red-400 hover:text-red-300">
              View on OSV <Icon name="external" className="h-3 w-3" />
            </a>
            {v.aliases.slice(0, 4).map((x) => (
              <span key={x} className="font-mono text-zinc-500">
                {x}
              </span>
            ))}
            {(v.patches ?? []).map((u) => (
              <a key={u} href={safeHref(u)} target="_blank" rel="noreferrer noopener" className="text-emerald-300/90 hover:text-emerald-200">
                patch ↗
              </a>
            ))}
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

// ⑤ AI developer brief: exploit conditions, how to check your code, workaround — from the advisory text only
function DevBrief({ v, r }) {
  const status = useAiStatus()
  const key = `sz.ai-vuln.${v.id}.${r.name}@${r.version}`
  const [state, setState] = useState(() => {
    try {
      return { data: JSON.parse(sessionStorage.getItem(key)), busy: false, error: null }
    } catch {
      return { data: null, busy: false, error: null }
    }
  })
  if (v.malicious) return null // malware: the incident steps above say what to do

  async function run() {
    setState({ data: null, busy: true, error: null })
    try {
      const data = await aiVuln(v, r)
      sessionStorage.setItem(key, JSON.stringify(data))
      setState({ data, busy: false, error: null })
    } catch (e) {
      setState({ data: null, busy: false, error: e.message })
    }
  }

  const d = state.data
  if (!d)
    return (
      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-red-500/20 bg-red-500/[0.04] px-3 py-2 text-xs">
        <span className="text-zinc-300">Am I actually affected, how do I check my code, and is there a workaround?</span>
        <Button variant="ghost" className="ml-auto !py-1 text-xs" onClick={run} disabled={state.busy || !status?.configured}>
          {state.busy ? <Spinner className="h-3 w-3" /> : '✦'} {state.busy ? 'Reading the advisory…' : 'Explain for developers'}
        </Button>
        {status && !status.configured && <span className="w-full text-zinc-500">AI is off on the server (no GROQ_API_KEY).</span>}
        {state.error && <span className="w-full text-amber-200">Failed: {state.error}</span>}
      </div>
    )
  return (
    <div className="space-y-3 rounded-lg border border-red-500/20 bg-red-500/[0.04] p-3 text-xs">
      <div className="text-[11px] font-semibold uppercase tracking-wider text-red-300/80">✦ Developer brief</div>
      {d.attack && (
        <p>
          <span className="text-zinc-500">What an attacker can do: </span>
          <span className="text-zinc-100">{d.attack}</span>
        </p>
      )}
      {d.affectedIf?.length > 0 && (
        <div>
          <div className="mb-1 text-zinc-500">You are affected only if:</div>
          <ul className="list-disc space-y-0.5 pl-5 text-zinc-200">
            {d.affectedIf.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
        </div>
      )}
      {d.checks?.length > 0 && (
        <div>
          <div className="mb-1 text-zinc-500">Check your code:</div>
          {d.checks.map((c) => (
            <div key={c.command} className="mb-1.5">
              <div className="text-zinc-300">{c.what}</div>
              <CopyLine text={c.command} />
            </div>
          ))}
        </div>
      )}
      {d.workaround && (
        <p>
          <span className="text-zinc-500">If you can&apos;t upgrade yet: </span>
          <span className="text-amber-100">{d.workaround}</span>
        </p>
      )}
      {d.fixNote && (
        <p>
          <span className="text-zinc-500">About the fix: </span>
          <span className="text-zinc-300">{d.fixNote}</span>
        </p>
      )}
      {!d.attack && !d.affectedIf?.length && !d.checks?.length && !d.workaround && <p className="text-zinc-400">The advisory text doesn&apos;t give exploit conditions or checks. Read it below.</p>}
      <p className="text-[10px] text-zinc-600">
        Written by AI ({d.model}) from this advisory&apos;s text only. Code searches use names that appear in the advisory{d.truncated ? '; the advisory was long, so only its first part was read' : ''}.
      </p>
    </div>
  )
}

function Info({ label, value, tone }) {
  const color = { red: 'text-red-300', green: 'text-emerald-300', amber: 'text-amber-200' }[tone] ?? 'text-zinc-100'
  return (
    <div className="rounded-lg border border-white/[0.07] bg-black/30 px-3 py-2">
      <div className="text-[10px] uppercase tracking-wider text-zinc-500">{label}</div>
      <div className={`mt-0.5 break-words font-mono text-xs ${color}`}>{value}</div>
    </div>
  )
}

/* ================================================================== */
/* Early warnings: live AI scan of community news for the user's stack */
/* ================================================================== */

function EarlyWarnings() {
  const ws = useWorkspace()
  const ai = useAiStatus()
  const [scanning, setScanning] = useState(false)
  const [error, setError] = useState(null)

  async function scan() {
    setScanning(true)
    setError(null)
    try {
      ws.setAlerts(await scanForEarlyWarnings(ws.packages, ws.appName, ws.profile))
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
  const inStack = (ws.alerts?.suspects ?? []).filter((s) => s.inStack && ALERT_STATUSES.has(s.status)).length
  return (
    <div className="space-y-6">
      {error && <div className="rounded-xl border border-amber-400/30 bg-amber-400/5 px-4 py-2.5 text-sm text-amber-200">News scan failed: {error}</div>}
      {ws.alerts && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Stat label="News items read" value={ws.alerts.scanned ?? '—'} sub={`scanned ${timeAgo(ws.alerts.scannedAt)}`} />
          <Stat label="Threats in your stack" value={inStack} tone={inStack ? 'danger' : 'safe'} />
          <Stat label="Other packages under attack" value={watch.length} />
          <Stat label="AI model" value={ws.alerts.model ? ws.alerts.model.split('/').pop() : '—'} sub="Groq · verified by npm/PyPI + OSV" />
        </div>
      )}
      <EarlyWarningsPanel alerts={ws.alerts} ai={ai} onScan={scan} scanning={scanning} showOther title="Early warnings for your packages" />
      {watch.length > 0 && (
        <section className="sz-panel p-5">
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

/* ================================================================== */
/* Official sources: latest GitHub-reviewed advisories                 */
/* ================================================================== */

function Official() {
  const { packages } = useWorkspace()
  const [ecosystem, setEcosystem] = useState('npm')
  const [severity, setSeverity] = useState('')
  const [mineOnly, setMineOnly] = useState(false)
  const [reload, setReload] = useState(0)
  const [state, setState] = useState({ key: null, items: [], error: null })

  const key = `${ecosystem}|${severity}|${mineOnly}|${reload}`
  const loading = state.key !== key
  const mineList = useMemo(
    // direct dependencies first: those are the ones you control
    () => [...new Set(packages.filter((p) => p.ecosystem === ecosystem).sort((a, b) => Number(b.direct !== false) - Number(a.direct !== false)).map((p) => p.name))],
    [packages, ecosystem],
  )
  const mine = useMemo(() => new Set(mineList), [mineList])

  useEffect(() => {
    let alive = true
    const load = async () => {
      try {
        const lists = mineOnly
          ? await Promise.all(mineList.slice(0, 15).map((name) => githubAdvisories({ ecosystem, severity: severity || undefined, affects: name, perPage: 10 })))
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
  }, [key, ecosystem, severity, mineOnly, mineList])

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <select value={ecosystem} onChange={(e) => setEcosystem(e.target.value)} className="rounded-full border border-white/10 bg-zinc-900 px-3 py-1.5 text-xs text-zinc-200 outline-none">
          {Object.entries(ECOSYSTEM_NAME).map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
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
          Only my packages{mineOnly && mineList.length > 15 ? ' (first 15, direct first)' : ''}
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
          {state.error}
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
              <li key={a.id} className={`sz-panel sz-lift sz-reveal border p-4 ${hits.length ? 'border-red-500/30 bg-red-500/[0.04]' : 'border-white/[0.07] bg-zinc-900/40'}`}>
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

/* ================================================================== */
/* Alert history: append-only, hash-chained log kept by the backend    */
/* ================================================================== */

const KIND = {
  malware: 'Malware',
  exploited: 'Exploited (KEV)',
  vulnerability: 'Vulnerability',
  'registry-signal': 'Registry signal',
  'early-warning': 'Early warning',
  investigation: 'Investigation',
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
        {integrity.ok ? `✓ Integrity verified: all ${integrity.count} records are hash-chained and unchanged.` : `✗ Tampering detected at record ${integrity.brokenAt + 1}: ${integrity.reason}.`}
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
            <li key={hash} className="sz-panel p-4">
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

/* ================================================================== */
/* Code fixes: reports uploaded by the CLI (sentinalzero fix --upload) */
/* ================================================================== */

function FixReports() {
  const [params] = useSearchParams()
  const [list, setList] = useState({ data: null, error: null })
  const [sel, setSel] = useState({ id: params.get('report'), report: null, error: null }) // ?tab=fixes&report=<id> opens one

  useEffect(() => {
    let alive = true
    getFixReports().then(
      (data) => alive && setList({ data, error: null }),
      (e) => alive && setList({ data: null, error: e.message }),
    )
    return () => {
      alive = false
    }
  }, [])

  useEffect(() => {
    if (!sel.id || sel.report?.id === sel.id) return
    let alive = true
    getFixReport(sel.id).then(
      (report) => alive && setSel((s) => ({ ...s, report, error: null })),
      (e) => alive && setSel((s) => ({ ...s, error: e.message })),
    )
    return () => {
      alive = false
    }
  }, [sel.id, sel.report?.id])

  if (list.error) return <Empty icon="!" title="Couldn't load fix reports">{list.error}</Empty>
  if (!list.data)
    return (
      <div className="flex items-center gap-3 py-16 text-sm text-zinc-400">
        <Spinner /> Loading fix reports…
      </div>
    )
  if (!list.data.length) return <CliHelp />

  const current = sel.report && sel.report.id === sel.id ? sel.report : null
  return (
    <div className="grid gap-6 xl:grid-cols-[320px_minmax(0,1fr)]">
      <div className="space-y-2">
        {list.data.map((r) => (
          <button
            key={r.id}
            onClick={() => setSel({ id: r.id, report: null, error: null })}
            className={`w-full rounded-xl border p-3 text-left transition ${sel.id === r.id ? 'border-red-500/40 bg-red-500/[0.06]' : 'border-white/[0.07] bg-zinc-900/40 hover:border-white/15'}`}
          >
            <div className="flex items-center gap-2">
              <span className="truncate font-semibold text-white">{r.project}</span>
              <Tag tone={r.mode === 'applied' ? 'green' : 'default'}>{r.mode === 'applied' ? 'applied' : 'dry run'}</Tag>
            </div>
            <div className="mt-0.5 text-[11px] text-zinc-500">{new Date(r.at).toLocaleString()}</div>
            <div className="mt-1.5 flex flex-wrap gap-x-3 text-[11px] text-zinc-400">
              <span>{r.summary.vulnerable} vulnerable</span>
              <span className="text-emerald-300/90">{r.summary.depChanges} dep · {r.summary.codeChanges} code fixes</span>
              {r.summary.review > 0 && <span className="text-amber-200">{r.summary.review} to review</span>}
            </div>
          </button>
        ))}
        <CliHelp compact />
      </div>
      <div className="min-w-0 sz-panel p-5">
        {!sel.id ? (
          <p className="text-sm text-zinc-500">Pick a report to see exactly what the CLI changed, why, and what is left to review.</p>
        ) : sel.error ? (
          <p className="text-sm text-amber-200">{sel.error}</p>
        ) : !current ? (
          <div className="flex items-center gap-3 text-sm text-zinc-400">
            <Spinner /> Loading report…
          </div>
        ) : (
          <>
            <div className="mb-4 flex justify-end">
              <Button variant="ghost" className="!py-1 text-xs" onClick={() => download(`sentinalzero-fix-${current.project}-${current.at.slice(0, 10)}.md`, current.markdown)}>
                ⤓ Download .md
              </Button>
            </div>
            <Markdown text={current.markdown} />
          </>
        )}
      </div>
    </div>
  )
}

function CliHelp({ compact = false }) {
  const steps = [
    ['Install the CLI (from the SentinalZero repo)', 'cd backend && npm link'],
    ['Preview the fixes for your project (writes nothing but the report)', 'sentinalzero fix ./my-app --dry-run'],
    ['Apply them, approving each change, and send the report here', 'sentinalzero fix ./my-app --upload'],
  ]
  return (
    <div className={`sz-panel ${compact ? 'p-3' : 'p-5'}`}>
      {!compact && (
        <>
          <div className="font-semibold text-white">No code-fix reports yet</div>
          <p className="mt-1 text-sm text-zinc-400">
            The SentinalZero CLI runs inside your project. It finds the code that uses your vulnerable packages, fixes only those lines (plus the dependency versions), shows you every
            diff to approve, and writes a report of what changed — which appears here.
          </p>
        </>
      )}
      <ol className={`space-y-2 ${compact ? 'text-[11px]' : 'mt-4 text-xs'}`}>
        {steps.map(([label, cmd], i) => (
          <li key={cmd}>
            <div className="text-zinc-400">
              {i + 1}. {label}
            </div>
            <CopyLine text={cmd} />
          </li>
        ))}
      </ol>
      {!compact && (
        <p className="mt-3 text-[11px] text-zinc-600">
          Needs GROQ_API_KEY for code analysis (models: gpt-oss-120b + 4 fallbacks), and SZ_BACKEND_URL + SZ_API_TOKEN to upload. It never runs your code or installs packages.
        </p>
      )}
    </div>
  )
}
