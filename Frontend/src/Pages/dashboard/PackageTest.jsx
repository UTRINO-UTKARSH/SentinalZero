import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import EarlyWarnings from '../../components/EarlyWarnings'
import { Button, Card, Empty, Icon, PageHeader, SeverityBadge, Spinner, Stat, Tag } from '../../components/ui'
import { aiParse, ALERT_STATUSES, scanForEarlyWarnings, useAiStatus } from '../../lib/ai'
import { parsePackages, pkgKey, runPackageTest } from '../../lib/packages'
import { timeAgo } from '../../lib/format'
import { alertFor, useWorkspace } from '../../lib/workspace'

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
  const fileInput = useRef(null)
  const earlyWarnings = (ws.alerts?.suspects ?? []).filter((s) => s.inStack && ALERT_STATUSES.has(s.status))

  // ① scan community news with AI for threats to these packages
  async function scanNews() {
    setScanning(true)
    try {
      ws.setAlerts(await scanForEarlyWarnings(ws.packages))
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
      const list = r.packages.map((p) => ({ name: p.name, version: p.status === 'version-not-found' ? null : p.version, ecosystem: p.ecosystem }))
      const badVersion = r.packages.filter((p) => p.status === 'version-not-found')
      if (list.length) {
        const merged = [...new Map([...ws.packages, ...list].map((p) => [pkgKey(p), p])).values()]
        ws.setPackages(merged)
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

  const resultsByKey = Object.fromEntries((ws.scan?.results ?? []).map((r) => [pkgKey(r), r]))
  const results = ws.scan?.results ?? []
  const vulnerable = results.filter((r) => r.status === 'vulnerable')
  const malware = results.filter((r) => r.vulns.some((v) => v.malicious))
  const outdated = results.filter((r) => r.latest && r.version && r.latest !== r.version)

  function addPackages(list, { replace = false, label } = {}) {
    if (!list.length) {
      setMessage({ tone: 'warn', text: 'No packages found. Use one per line, e.g. chalk@5.6.1 or requests==2.31.0.' })
      return
    }
    const merged = replace ? list : [...new Map([...ws.packages, ...list].map((p) => [pkgKey(p), p])).values()]
    ws.setPackages(merged)
    setMessage({ tone: 'ok', text: `${replace ? 'Loaded' : 'Added'} ${list.length} packages${label ? ` from ${label}` : ''}.` })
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
    try {
      const list = parsePackages(await file.text(), { fileName: file.name, ecosystem })
      addPackages(list, { replace: true, label: file.name })
      if (/package(-lock)?\.json$/i.test(file.name)) {
        const name = JSON.parse(await file.text()).name
        if (name) ws.setAppName(name)
      }
    } catch {
      setMessage({ tone: 'warn', text: `Couldn't read ${file.name}. Upload package.json, package-lock.json or requirements.txt.` })
    }
  }

  async function run() {
    setMessage(null)
    setProgress('Starting…')
    try {
      ws.setScan(await runPackageTest(ws.packages, setProgress))
    } catch (e) {
      setMessage({ tone: 'warn', text: `Package test failed: ${e.message}. Check your connection and try again.` })
    }
    setProgress(null)
  }

  return (
    <>
      <PageHeader
        title="Package test"
        subtitle="Check every package you use against OSV.dev, the open-source vulnerability and malware database, and see which ones are out of date."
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
        <div
          className={`mb-6 rounded-xl border px-4 py-3 text-sm ${
            message.tone === 'ok' ? 'border-emerald-500/20 bg-emerald-500/5 text-emerald-200' : 'border-amber-400/20 bg-amber-400/5 text-amber-200'
          }`}
        >
          {message.text}
        </div>
      )}

      <div className="mb-6">
        <EarlyWarnings alerts={ws.alerts} ai={ai} onScan={scanNews} scanning={scanning} />
      </div>

      {ws.scan && (
        <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-6">
          <Stat label="Tested" value={results.length} sub={`${timeAgo(ws.scan.at)}`} />
          <Stat
            label="Early warnings"
            value={earlyWarnings.filter((s) => s.status === 'early-warning').length}
            tone={earlyWarnings.some((s) => s.status === 'early-warning') ? 'danger' : 'default'}
            sub="from community news (AI)"
          />
          <Stat label="Vulnerable" value={vulnerable.length} tone={vulnerable.length ? 'danger' : 'safe'} sub="packages with known issues" />
          <Stat label="Malware" value={malware.length} tone={malware.length ? 'danger' : 'safe'} sub="compromised releases" />
          <Stat label="Clean" value={results.filter((r) => r.status === 'clean').length} tone="safe" sub="no known issues" />
          <Stat label="Outdated" value={outdated.length} tone={outdated.length ? 'warn' : 'default'} sub="newer version available" />
        </div>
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
              className={`mt-4 cursor-pointer rounded-xl border border-dashed p-5 text-center transition ${
                dragging ? 'border-red-500 bg-red-500/10' : 'border-white/15 hover:border-white/30'
              }`}
            >
              <Icon name="upload" className="mx-auto h-6 w-6 text-zinc-500" />
              <div className="mt-2 text-sm font-medium text-zinc-200">Drop or choose a file</div>
              <div className="mt-0.5 text-xs text-zinc-500">package.json · package-lock.json · requirements.txt</div>
              <input
                ref={fileInput}
                type="file"
                accept=".json,.txt"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  if (f) handleFile(f)
                  e.target.value = ''
                }}
              />
            </div>

            <div className="my-4 flex items-center gap-3 text-[11px] uppercase tracking-widest text-zinc-600">
              <span className="h-px flex-1 bg-white/10" /> or paste <span className="h-px flex-1 bg-white/10" />
            </div>

            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={5}
              placeholder={'chalk@5.6.1\nlodash 4.17.20\nrequests==2.31.0\nexpress'}
              className="w-full rounded-lg border border-white/10 bg-black/40 px-3 py-2 font-mono text-sm text-white outline-none placeholder:text-zinc-600 focus:border-red-500/50"
            />
            <div className="mt-2 flex items-center gap-2">
              <select
                value={ecosystem}
                onChange={(e) => setEcosystem(e.target.value)}
                className="rounded-lg border border-white/10 bg-black/40 px-2 py-1.5 text-xs text-zinc-200 outline-none"
              >
                <option value="npm">npm</option>
                <option value="pypi">PyPI</option>
              </select>
              <span className="text-[11px] text-zinc-500">No version? We test the latest.</span>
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
        </div>

        {/* package table */}
        <Card
          title={`Packages · ${ws.packages.length}`}
          pad={false}
          right={
            vulnerable.length > 0 && (
              <Link to="../reports" className="text-xs font-semibold text-red-400 hover:text-red-300">
                View reports →
              </Link>
            )
          }
        >
          {ws.packages.length === 0 ? (
            <div className="p-5">
              <Empty icon="▢" title="No packages yet">
                Upload a manifest or paste a list on the left, then run the test.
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
                    <th className="px-3 py-3 font-semibold">Top issue</th>
                    <th className="w-10" />
                  </tr>
                </thead>
                <tbody>
                  {ws.packages.map((p) => {
                    const r = resultsByKey[pkgKey(p)]
                    const top = r?.vulns[0]
                    const isOutdated = r?.latest && r.version && r.latest !== r.version
                    return (
                      <tr key={pkgKey(p)} className="border-b border-white/[0.04] last:border-0 hover:bg-white/[0.02]">
                        <td className="px-5 py-3">
                          <div className="font-mono font-medium text-white">{p.name}</div>
                          <div className="text-[11px] text-zinc-500">{p.ecosystem === 'pypi' ? 'PyPI' : 'npm'}</div>
                        </td>
                        <td className="px-3 py-3 font-mono text-zinc-300">
                          {r?.version ?? p.version ?? <span className="text-zinc-500">latest</span>}
                          {r?.versionFrom === 'latest' && <div className="text-[10px] text-zinc-500">resolved latest</div>}
                        </td>
                        <td className={`px-3 py-3 font-mono ${isOutdated ? 'text-amber-300' : 'text-zinc-500'}`}>{r?.latest ?? '—'}</td>
                        <td className="px-3 py-3">
                          <div className="flex flex-col items-start gap-1">
                            <Status r={r} />
                            <EarlyFlag alert={alertFor(ws.alerts, p)} />
                          </div>
                        </td>
                        <td className="max-w-xs px-3 py-3">
                          {top ? (
                            <div className="flex items-center gap-2">
                              <SeverityBadge level={top.severity} />
                              <span className="truncate text-xs text-zinc-300" title={top.title}>
                                {top.title}
                              </span>
                            </div>
                          ) : (
                            <span className="text-xs text-zinc-600">—</span>
                          )}
                        </td>
                        <td className="pr-4">
                          <button
                            onClick={() => ws.setPackages(ws.packages.filter((x) => pkgKey(x) !== pkgKey(p)))}
                            className="rounded p-1 text-zinc-600 hover:bg-white/5 hover:text-zinc-200"
                            aria-label={`Remove ${p.name}`}
                          >
                            <Icon name="close" className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
    </>
  )
}

// ① flag from the AI news filter, shown next to the OSV result
function EarlyFlag({ alert }) {
  if (!alert || !ALERT_STATUSES.has(alert.status)) return null
  const label = { 'early-warning': '⚠ Early warning', confirmed: 'Reported + in OSV', 'unknown-version': 'Reported — check version' }[alert.status]
  return (
    <span title={`${alert.summary} (${alert.sources.length} source${alert.sources.length === 1 ? '' : 's'})`}>
      <Tag tone={alert.status === 'early-warning' ? 'red' : 'amber'}>{label}</Tag>
    </span>
  )
}

function Status({ r }) {
  if (!r) return <span className="text-xs text-zinc-500">Not tested</span>
  if (r.status === 'error') return <Tag tone="amber">{r.error}</Tag>
  if (r.status === 'clean') return <Tag tone="green">✓ Clean</Tag>
  const malware = r.vulns.some((v) => v.malicious)
  return <Tag tone="red">{malware ? '☠ Malware' : `${r.vulns.length} issue${r.vulns.length > 1 ? 's' : ''}`}</Tag>
}
