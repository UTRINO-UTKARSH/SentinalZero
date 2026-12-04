import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import EarlyWarnings from '../../components/EarlyWarnings'
import { Button, Card, Empty, Icon, PageHeader, SeverityBadge, Spinner, Stat, Tag } from '../../components/ui'
import { aiParse, ALERT_STATUSES, scanForEarlyWarnings, useAiStatus } from '../../lib/ai'
import { moneyRange, timeAgo } from '../../lib/format'
import { ECOSYSTEM_LABEL, parseFile, parsePackages, pkgKey, resultKey, runPackageTest } from '../../lib/packages'
import { getWatch, HANDLES, runWatch, setWatch } from '../../lib/watch'
import { INVESTIGATION_STATUS, shownStatus } from '../../lib/investigation'
import { alertFor, useWorkspace } from '../../lib/workspace'

const ACCEPT = '.json,.txt,.lock,.yaml,.yml,.toml,.mod,.xml,.in'
const PAGE = 200

export default function PackageTest() {
  const ws = useWorkspace()
  const ai = useAiStatus()
  const [text, setText] = useState('')
  const [ecosystem, setEcosystem] = useState('npm')
  const [message, setMessage] = useState(null) // { tone, text }
  const [progress, setProgress] = useState(null)
  const [dragging, setDragging] = useState(false)
  const [parsing, setParsing] = useState(false)
  const [scanning, setScanning] = useState(false)
  const [uploading, setUploading] = useState(null) // file name while the backend parses it
  const [view, setView] = useState('attention')
  const [shown, setShown] = useState(PAGE)
  const fileInput = useRef(null)
  const earlyWarnings = (ws.alerts?.suspects ?? []).filter((s) => s.inStack && ALERT_STATUSES.has(s.status))

  // ① scan community news with AI for threats to these packages
  async function scanNews() {
    setScanning(true)
    try {
      ws.setAlerts(await scanForEarlyWarnings(ws.packages, ws.appName, ws.profile))
    } catch (e) {
      setMessage({ tone: 'warn', text: `News scan failed: ${e.message}` })
    }
    setScanning(false)
  }

  // ② let the AI pull packages out of anything pasted; every one is verified against npm / PyPI
  async function handleAI() {
    setParsing(true)
    setMessage(null)
    try {
      const r = await aiParse(text, ecosystem)
      const list = r.packages.map((p) => ({ name: p.name, version: p.status === 'version-not-found' ? null : p.version, ecosystem: p.ecosystem, direct: true }))
      const badVersion = r.packages.filter((p) => p.status === 'version-not-found')
      if (list.length) {
        ws.setPackages([...new Map([...ws.packages, ...list].map((p) => [pkgKey(p), p])).values()])
        setText('')
      }
      const parts = [`AI found ${list.length} package${list.length === 1 ? '' : 's'}, all verified on npm/PyPI`]
      if (badVersion.length) parts.push(`${badVersion.map((p) => `${p.name}@${p.version}`).join(', ')}: that version doesn't exist, so the latest will be tested`)
      if (r.rejected.length) parts.push(`ignored (not real packages): ${r.rejected.map((p) => p.name).join(', ')}`)
      if (r.notes?.length) parts.push(...r.notes)
      setMessage({ tone: list.length ? 'ok' : 'warn', text: list.length ? `${parts.join('. ')}.` : 'The AI found no packages in that text.' })
    } catch (e) {
      setMessage({ tone: 'warn', text: `AI extraction failed: ${e.message}` })
    }
    setParsing(false)
  }

  const results = useMemo(() => ws.scan?.results ?? [], [ws.scan])
  const resultsByKey = useMemo(() => new Map(results.map((r) => [resultKey(r), r])), [results])
  const s = ws.scan?.summary

  function addPackages(list, { replace = false, label, warnings = [] } = {}) {
    if (!list.length) {
      setMessage({ tone: 'warn', text: 'No packages found. Use one per line, e.g. chalk@5.6.1 or requests==2.31.0.' })
      return
    }
    const merged = replace ? list : [...new Map([...ws.packages, ...list].map((p) => [pkgKey(p), p])).values()]
    ws.setPackages(merged)
    const direct = list.filter((p) => p.direct === true).length
    const indirect = list.filter((p) => p.direct === false).length
    const breakdown = indirect ? ` (${direct} direct, ${indirect} indirect)` : ''
    setMessage({ tone: warnings.length ? 'warn' : 'ok', text: [`${replace ? 'Loaded' : 'Added'} ${list.length} packages${breakdown}${label ? ` from ${label}` : ''}.`, ...warnings].join(' ') })
    setView(indirect ? 'direct' : 'all')
  }

  function handleText(replace) {
    try {
      addPackages(parsePackages(text, { ecosystem }), { replace })
      setText('')
    } catch {
      setMessage({ tone: 'warn', text: 'Could not read that list.' })
    }
  }

  async function handleFile(file) {
    setMessage(null)
    if (file.size > 4 * 1024 * 1024) return setMessage({ tone: 'warn', text: `${file.name} is larger than 4 MB (the hosting limit). Upload the lockfile of one app at a time.` })
    let content
    try {
      content = await file.text()
    } catch {
      return setMessage({ tone: 'warn', text: `Couldn't open ${file.name}.` })
    }
    setUploading(file.name)
    try {
      const r = await parseFile(file.name, content)
      addPackages(r.packages, { replace: true, label: `${file.name} (${r.format})`, warnings: r.warnings })
      if (/package(-lock)?\.json$/i.test(file.name)) {
        try {
          const name = JSON.parse(content).name
          if (name) ws.setAppName(name)
        } catch {
          /* name is optional */
        }
      }
    } catch (e) {
      // Not a known dependency file (e.g. notes.txt, deps.txt): if it reads as a plain list
      // ("chalk@5.6.1", "requests==2.31.0"), use it; otherwise put it in the box for "Extract with AI".
      const lines = content.split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith('#'))
      const list = e.status === 400 && content.length < 200_000 ? parsePackages(content, { ecosystem }) : []
      if (list.length && list.length >= lines.length * 0.6) {
        addPackages(list, { replace: true, label: `${file.name} (plain list)` })
      } else if (e.status === 400 && content.length < 20_000) {
        setText(content)
        setMessage({
          tone: 'warn',
          text: `${file.name} isn't a dependency file I recognise, so I put its text in the box below. ${ai?.configured ? 'Click "✦ Extract with AI" to pull the packages out of it.' : 'Edit it to one package per line, then click Add.'}`,
        })
      } else {
        setMessage({ tone: 'warn', text: `Couldn't read ${file.name}: ${e.message}` })
      }
    } finally {
      setUploading(null)
    }
  }

  async function run() {
    setMessage(null)
    setProgress(`Testing ${ws.packages.length} packages: versions, OSV, registry signals, exploitation data…`)
    try {
      ws.setScan(await runPackageTest(ws.packages, ws.profile))
      setView('attention')
      setShown(PAGE)
    } catch (e) {
      setMessage({ tone: 'warn', text: `Package test failed: ${e.message}` })
    }
    setProgress(null)
  }

  // rows: the package list, joined with its result; sorted by priority once tested
  const rows = useMemo(() => {
    const list = ws.packages.map((p) => ({ p, r: resultsByKey.get(pkgKey(p)) }))
    list.sort((a, b) => (b.r?.priority ?? -1) - (a.r?.priority ?? -1) || Number(b.p.direct === true) - Number(a.p.direct === true))
    return list
  }, [ws.packages, resultsByKey])
  const needsAttention = (x) => x.r && (x.r.priority >= 40 || x.r.status === 'vulnerable' || x.r.status === 'suspicious') || alertFor(ws.alerts, x.p)
  const filtered = rows.filter((x) => (view === 'attention' ? needsAttention(x) : view === 'direct' ? x.p.direct !== false : true))
  const hasIndirect = ws.packages.some((p) => p.direct === false)

  return (
    <>
      <PageHeader
        title="Package test"
        subtitle="Every package you use — including indirect dependencies from your lockfile — checked against OSV.dev, live registry signals (hijacked maintainers, new install scripts, missing provenance, typosquats) and real-world exploitation data."
        actions={
          <Button onClick={run} disabled={!!progress || ws.packages.length === 0}>
            {progress ? <Spinner /> : <Icon name="package" />}
            {progress ? 'Testing…' : `Run test (${ws.packages.length})`}
          </Button>
        }
      />

      {progress && (
        <div className="mb-6 flex items-center gap-3 rounded-xl border border-red-500/20 bg-red-500/5 px-4 py-3 text-sm text-red-200">
          <Spinner /> {progress}
        </div>
      )}
      {message && (
        <div className={`mb-6 rounded-xl border px-4 py-3 text-sm ${message.tone === 'ok' ? 'border-emerald-500/20 bg-emerald-500/5 text-emerald-200' : 'border-amber-400/20 bg-amber-400/5 text-amber-200'}`}>
          {message.text}
        </div>
      )}

      <div className="mb-6">
        <EarlyWarnings alerts={ws.alerts} ai={ai} onScan={scanNews} scanning={scanning} />
      </div>

      {ws.scan && s && (
        <>
          <div className="mb-3 grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
            <Stat label="Tested" value={s.total} sub={`${s.direct} direct · ${s.indirect} indirect · ${timeAgo(ws.scan.at)}`} />
            <Stat label="Early warnings" value={earlyWarnings.filter((x) => shownStatus(x) === 'early-warning').length} tone={earlyWarnings.some((x) => shownStatus(x) === 'early-warning') ? 'danger' : 'default'} sub="from news (AI)" />
            <Stat label="Malware" value={s.malware} tone={s.malware ? 'danger' : 'safe'} sub="known malicious versions" />
            <Stat label="Exploited" value={s.kevUnknown ? '?' : s.kev} tone={s.kevUnknown ? 'warn' : s.kev ? 'danger' : 'safe'} sub={s.kevUnknown ? 'CISA KEV unreachable' : 'CISA KEV: attacked now'} />
            <Stat label="Vulnerable" value={s.vulnerable} tone={s.vulnerable ? 'danger' : 'safe'} sub="packages with known issues" />
            <Stat label="Suspicious" value={s.suspicious} tone={s.suspicious ? 'warn' : 'safe'} sub="registry red flags, no CVE yet" />
            <Stat label="Money at risk" value={s.moneyAtRisk ? moneyRange(s.moneyAtRisk) : '—'} tone={s.moneyAtRisk?.high ? 'danger' : 'default'} sub={s.moneyAtRisk ? 'estimate from your profile' : 'set your app profile'} />
          </div>
          {ws.scan.warnings?.length > 0 && (
            <ul className="mb-6 space-y-1 text-xs text-amber-200/80">
              {ws.scan.warnings.map((w) => (
                <li key={w}>! {w}</li>
              ))}
            </ul>
          )}
        </>
      )}

      <div className="grid gap-6 xl:grid-cols-[360px_minmax(0,1fr)]">
        {/* input */}
        <div className="space-y-6">
          <Card title="Add packages">
            <label className="text-xs text-zinc-500">App name</label>
            <input
              value={ws.appName}
              onChange={(e) => ws.setAppName(e.target.value)}
              className="mt-1 w-full rounded-lg border border-white/10 bg-black/40 px-3 py-2 text-sm text-white outline-none focus:border-red-500/50"
            />

            <div
              onDragOver={(e) => {
                e.preventDefault()
                setDragging(true)
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault()
                setDragging(false)
                const f = e.dataTransfer.files?.[0]
                if (f) handleFile(f)
              }}
              onClick={() => fileInput.current.click()}
              className={`mt-4 cursor-pointer rounded-xl border border-dashed p-5 text-center transition ${dragging ? 'border-red-500 bg-red-500/10' : 'border-white/15 hover:border-white/30'}`}
            >
              <Icon name="upload" className="mx-auto h-6 w-6 text-zinc-500" />
              <div className="mt-2 text-sm font-medium text-zinc-200">Drop or choose a file</div>
              <div className="mt-0.5 text-xs text-zinc-500">
                <span className="text-zinc-300">Lockfiles test everything installed:</span> package-lock.json · yarn.lock · pnpm-lock.yaml · poetry.lock · Pipfile.lock · uv.lock ·
                Cargo.lock · go.mod — or package.json · requirements.txt · pom.xml · a GitHub Actions workflow
              </div>
              <input
                ref={fileInput}
                type='file'
                accept={ACCEPT}
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  if (f) handleFile(f)
                  e.target.value = ''
                }}
              />
            </div>

            {/* upload result, right where the user is looking (the page-level message is far above) */}
            {uploading ? (
              <div className="mt-2 flex items-center gap-2 text-xs text-zinc-400">
                <Spinner className="h-3 w-3" /> Reading {uploading}… (the first request can take up to a minute while the server wakes up)
              </div>
            ) : (
              message && (
                <div className={`mt-2 rounded-lg px-3 py-2 text-xs ${message.tone === 'ok' ? 'bg-emerald-500/10 text-emerald-200' : 'bg-amber-400/10 text-amber-200'}`}>{message.text}</div>
              )
            )}

            <div className="my-4 flex items-center gap-3 text-[11px] uppercase tracking-widest text-zinc-600">
              <span className="h-px flex-1 bg-white/10" /> or paste <span className="h-px flex-1 bg-white/10" />
            </div>

            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={5}
              placeholder={'chalk@5.6.1\nlodash@^4.17.0\nrequests==2.31.0\nexpress'}
              className="w-full rounded-lg border border-white/10 bg-black/40 px-3 py-2 font-mono text-sm text-white outline-none placeholder:text-zinc-600 focus:border-red-500/50"
            />
            <div className="mt-2 flex items-center gap-2">
              <select value={ecosystem} onChange={(e) => setEcosystem(e.target.value)} className="rounded-lg border border-white/10 bg-black/40 px-2 py-1.5 text-xs text-zinc-200 outline-none">
                <option value="npm">npm</option>
                <option value="pypi">PyPI</option>
              </select>
              <span className="text-[11px] text-zinc-500">Ranges resolve to what npm installs today; no version = latest.</span>
            </div>
            <div className="mt-3 flex gap-2">
              <Button className="flex-1" onClick={() => handleText(false)} disabled={!text.trim()}>
                Add
              </Button>
              <Button variant="ghost" className="flex-1" onClick={() => handleText(true)} disabled={!text.trim()}>
                Replace list
              </Button>
            </div>
            <Button
              variant="ghost"
              className="mt-2 w-full border-red-500/30 text-red-200 hover:bg-red-600/10"
              onClick={handleAI}
              disabled={!text.trim() || parsing || !ai?.configured}
              title={ai?.configured ? 'Paste anything — npm ls / pip freeze output, a Dockerfile, a README, an error log, or "we use React 18 and axios"' : 'AI is off: set GROQ_API_KEY in backend/.env'}
            >
              {parsing ? <Spinner className="h-3.5 w-3.5" /> : '✦'} {parsing ? 'Extracting…' : 'Extract with AI'}
            </Button>
            <p className="mt-1.5 text-[11px] text-zinc-500">
              {ai?.configured ? 'Paste anything: logs, npm ls, pip freeze, a Dockerfile, a README or plain text. Every package is verified on npm/PyPI.' : 'AI extraction is off (no GROQ_API_KEY).'}
            </p>
          </Card>

          <ProfileCard />
          <WatchCard />
        </div>

        {/* package table */}
        <Card
          title={`Packages · ${ws.packages.length}`}
          pad={false}
          right={
            <div className="flex items-center gap-1">
              {[
                ['attention', 'Needs attention'],
                ...(hasIndirect ? [['direct', 'Direct']] : []),
                ['all', 'All'],
              ].map(([id, label]) => (
                <button
                  key={id}
                  onClick={() => {
                    setView(id)
                    setShown(PAGE)
                  }}
                  className={`rounded-full px-2.5 py-1 text-[11px] font-medium ${view === id ? 'bg-white text-black' : 'text-zinc-400 hover:text-white'}`}
                >
                  {label}
                </button>
              ))}
              {s?.vulnerable > 0 && (
                <Link to="../reports" className="ml-2 text-xs font-semibold text-red-400 hover:text-red-300">
                  Reports →
                </Link>
              )}
            </div>
          }
        >
          {ws.packages.length === 0 ? (
            <div className="p-5">
              <Empty icon="▢" title="No packages yet">
                Upload a lockfile or paste a list on the left, then run the test.
              </Empty>
            </div>
          ) : filtered.length === 0 ? (
            <div className="p-5">
              <Empty icon="✓" title={ws.scan ? 'Nothing needs attention' : 'Not tested yet'}>
                {ws.scan ? 'No vulnerabilities, malware or registry red flags in the tested packages.' : 'Run the test to see which packages need attention.'}
                <div className="mt-3">
                  <button onClick={() => setView('all')} className="text-xs text-red-400 hover:text-red-300">
                    Show all {ws.packages.length} packages
                  </button>
                </div>
              </Empty>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-[11px] uppercase tracking-wider text-zinc-500">
                  <tr className="border-b border-white/[0.07]">
                    <th className="px-5 py-3 font-semibold">Package</th>
                    <th className="px-3 py-3 font-semibold">Version</th>
                    <th className="px-3 py-3 font-semibold">Latest</th>
                    <th className="px-3 py-3 font-semibold">Status</th>
                    <th className="px-3 py-3 font-semibold">Top finding</th>
                    <th className="px-3 py-3 text-right font-semibold" title="0–100: severity × chance of exploitation × exposure × what your app handles">
                      Priority
                    </th>
                    <th className="w-10" />
                  </tr>
                </thead>
                <tbody>
                  {filtered.slice(0, shown).map(({ p, r }) => (
                    <Row key={pkgKey(p)} p={p} r={r} alert={alertFor(ws.alerts, p)} onRemove={() => ws.setPackages(ws.packages.filter((x) => pkgKey(x) !== pkgKey(p)))} />
                  ))}
                </tbody>
              </table>
              {filtered.length > shown && (
                <div className="border-t border-white/[0.07] p-3 text-center">
                  <button onClick={() => setShown(shown + PAGE)} className="text-xs text-red-400 hover:text-red-300">
                    Show {Math.min(PAGE, filtered.length - shown)} more of {filtered.length - shown}
                  </button>
                </div>
              )}
            </div>
          )}
        </Card>
      </div>
    </>
  )
}

function Row({ p, r, alert, onRemove }) {
  const top = r?.vulns?.[0]
  const signal = r?.signals?.find((x) => x.severity !== 'low')
  const isOutdated = r?.latest && r.version && r.latest !== r.version
  return (
    <tr className="border-b border-white/[0.04] last:border-0 hover:bg-white/[0.02]">
      <td className="px-5 py-3">
        <div className="font-mono font-medium text-white">{p.name}</div>
        <div className="flex flex-wrap gap-x-2 text-[11px] text-zinc-500">
          <span>{ECOSYSTEM_LABEL[p.ecosystem] ?? p.ecosystem}</span>
          {p.direct === false && <span>indirect{p.via ? ` · via ${p.via}` : ''}</span>}
          {p.dev && <span>dev</span>}
        </div>
      </td>
      <td className="px-3 py-3 font-mono text-zinc-300">
        {r?.version ?? p.version ?? <span className="text-zinc-500">{p.range ?? 'latest'}</span>}
        {r?.versionFrom === 'range' && <div className="text-[10px] text-amber-300/80">from {p.range} (today)</div>}
        {r?.versionFrom === 'latest' && <div className="text-[10px] text-zinc-500">resolved latest</div>}
      </td>
      <td className={`px-3 py-3 font-mono ${isOutdated ? 'text-amber-300' : 'text-zinc-500'}`}>{r?.latest ?? '—'}</td>
      <td className="px-3 py-3">
        <div className="flex flex-col items-start gap-1">
          <Status r={r} />
          <EarlyFlag alert={alert} />
        </div>
      </td>
      <td className="max-w-xs px-3 py-3">
        {top ? (
          <div className="flex items-center gap-2">
            <SeverityBadge level={top.severity} />
            {top.kev && <Tag tone="red">KEV</Tag>}
            <span className="truncate text-xs text-zinc-300" title={top.title}>
              {top.title}
            </span>
          </div>
        ) : signal ? (
          <span className="text-xs" title={signal.detail}>
            <span className={signal.severity === 'high' ? 'text-red-300' : 'text-amber-200'}>⚑ {signal.title}</span>
          </span>
        ) : (
          <span className="text-xs text-zinc-600">—</span>
        )}
      </td>
      <td className="px-3 py-3 text-right font-mono text-xs">
        {r?.investigations?.map((i) => <InvestigationFlag key={i.id} item={i} />)}
        {r ? <span className={r.priority >= 70 ? 'font-bold text-red-300' : r.priority >= 40 ? 'text-amber-200' : 'text-zinc-500'}>{r.priority}</span> : '—'}
      </td>
      <td className="pr-4">
        <button onClick={onRemove} className="rounded p-1 text-zinc-600 hover:bg-white/5 hover:text-zinc-200" aria-label={`Remove ${p.name}`}>
          <Icon name="close" className="h-3.5 w-3.5" />
        </button>
      </td>
    </tr>
  )
}

// what the AI parliament + code checks concluded about a news report on this package
function InvestigationFlag({ item }) {
  const st = INVESTIGATION_STATUS[item.status]
  return (
    <span className="mr-2 inline-block" title={`News report: ${item.claim}`}>
      <Tag tone={st?.tone}>News: {st?.label ?? item.status}</Tag>
    </span>
  )
}

// ① flag from the AI news filter, shown next to the OSV result
function EarlyFlag({ alert }) {
  const status = alert && shownStatus(alert)
  if (!alert || !ALERT_STATUSES.has(status)) return null
  const label = { 'source-unavailable': 'Reported — could not verify', 'early-warning': '⚠ Early warning', confirmed: 'Reported + in OSV', 'single-source': 'Unconfirmed report', 'unknown-version': 'Reported — check version' }[status]
  return (
    <span title={`${alert.summary} (${alert.sources.length} source${alert.sources.length === 1 ? '' : 's'})`}>
      <Tag tone={status === 'early-warning' ? 'red' : 'amber'}>{label}</Tag>
    </span>
  )
}

function Status({ r }) {
  if (!r) return <span className="text-xs text-zinc-500">Not tested</span>
  if (r.status === 'error') return <Tag tone="amber">{r.error}</Tag>
  if (r.status === 'suspicious') return <Tag tone="amber">⚑ Suspicious</Tag>
  if (r.status === 'clean') return <Tag tone="green">✓ Clean</Tag>
  const malware = r.vulns.some((v) => v.malicious)
  return <Tag tone="red">{malware ? '☠ Malware' : `${r.vulns.length} issue${r.vulns.length > 1 ? 's' : ''}`}</Tag>
}

/* ---------------- fintech profile: drives priority and money-at-risk ---------------- */

function ProfileCard() {
  const { profile, setProfile } = useWorkspace()
  const toggle = (h) => setProfile({ handles: profile.handles.includes(h) ? profile.handles.filter((x) => x !== h) : [...profile.handles, h] })
  return (
    <Card title="App risk profile">
      <p className="mb-3 text-xs text-zinc-500">What does this app do? It changes priorities (a bug in a signing library matters more in a wallet) and the money-at-risk estimate.</p>
      <div className="space-y-1.5">
        {Object.entries(HANDLES).map(([id, label]) => (
          <label key={id} className="flex cursor-pointer items-center gap-2 text-sm text-zinc-300">
            <input type="checkbox" checked={profile.handles.includes(id)} onChange={() => toggle(id)} className="accent-red-600" />
            {label}
          </label>
        ))}
      </div>
      <label className="mt-4 block text-xs text-zinc-500">Value this app can move or expose (e.g. daily volume, wallet balances)</label>
      <div className="mt-1 flex gap-2">
        <select
          value={profile.currency}
          onChange={(e) => setProfile({ currency: e.target.value })}
          className="rounded-lg border border-white/10 bg-black/40 px-2 py-1.5 text-xs text-zinc-200 outline-none"
        >
          <option value="INR">₹</option>
          <option value="USD">$</option>
        </select>
        <input
          type="number"
          min="0"
          value={profile.valueAtRisk ?? ''}
          onChange={(e) => setProfile({ valueAtRisk: e.target.value === '' ? null : Math.max(0, Number(e.target.value)) })}
          placeholder="e.g. 5000000"
          className="min-w-0 flex-1 rounded-lg border border-white/10 bg-black/40 px-3 py-1.5 text-sm text-white outline-none focus:border-red-500/50"
        />
      </div>
      <p className="mt-2 text-[11px] text-zinc-600">Stays in this browser and is sent only to your SentinalZero backend. Re-run the test after changing it.</p>
    </Card>
  )
}

/* ---------------- background watcher ---------------- */

function WatchCard() {
  const ws = useWorkspace()
  const [state, setState] = useState({ status: null, error: null, busy: false })

  useEffect(() => {
    let alive = true
    getWatch().then(
      (status) => alive && setState((s) => ({ ...s, status })),
      (e) => alive && setState((s) => ({ ...s, error: e.message })),
    )
    return () => {
      alive = false
    }
  }, [])

  async function act(fn) {
    setState((s) => ({ ...s, busy: true, error: null }))
    try {
      const status = await fn()
      setState({ status, error: null, busy: false })
    } catch (e) {
      setState((s) => ({ ...s, busy: false, error: e.message }))
    }
  }

  const st = state.status
  return (
    <Card title="Background watch">
      <p className="text-xs text-zinc-500">
        The backend re-tests these packages every {st?.intervalMinutes || 60} minutes and records new findings in the tamper-evident alert history
        {st?.webhook ? `, sending them to your ${st.webhook === 'json' ? 'webhook' : st.webhook}` : ''}. No one has to open the dashboard.
      </p>
      {st && (
        <div className="mt-3 space-y-1 text-xs text-zinc-400">
          <div>
            Status: <span className={st.enabled ? 'text-emerald-300' : 'text-zinc-300'}>{st.enabled ? `watching ${st.packages} packages` : 'off'}</span>
          </div>
          {st.lastRun && (
            <div>
              Last run {timeAgo(st.lastRun)}: {st.lastResult?.newAlerts ?? 0} new alert(s){st.lastResult?.errors?.length ? ` · ${st.lastResult.errors[0]}` : ''}
            </div>
          )}
          {!st.webhook && (
            <div className="text-amber-200/80">
              No webhook: set <code>ALERT_WEBHOOK_URL</code> (Discord/Slack) in backend/.env to get pushed alerts.
            </div>
          )}
          {!st.intervalMinutes && <div className="text-amber-200/80">Scheduler is off (WATCH_INTERVAL_MINUTES=0).</div>}
        </div>
      )}
      {state.error && <p className="mt-2 text-xs text-amber-300">{state.error}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button
          className="!py-1.5 text-xs"
          disabled={state.busy || !ws.packages.length}
          onClick={() => act(() => setWatch({ enabled: true, appName: ws.appName, packages: ws.packages, profile: ws.profile }))}
        >
          {st?.enabled ? 'Update watched packages' : 'Watch these packages'}
        </Button>
        {st?.enabled && (
          <Button variant="ghost" className="!py-1.5 text-xs" disabled={state.busy} onClick={() => act(() => setWatch({ enabled: false }))}>
            Stop
          </Button>
        )}
        {st?.enabled && (
          <Button variant="ghost" className="!py-1.5 text-xs" disabled={state.busy} onClick={() => act(runWatch)}>
            {state.busy ? <Spinner className="h-3 w-3" /> : null} Run now
          </Button>
        )}
      </div>
    </Card>
  )
}
