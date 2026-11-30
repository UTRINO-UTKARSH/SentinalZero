import { useEffect, useState } from 'react'
import Header from '../components/Header'
import Summary from '../components/Summary'
import ThreatList from '../components/ThreatList'
import ThreatDetail from '../components/ThreatDetail'
import AuditLog from '../components/AuditLog'
import { getApp, getThreats, parseManifest } from '../lib/api'

export default function Dashboard() {
  const [app, setApp] = useState(null)
  const [uploaded, setUploaded] = useState(null) // { name, dependencies } from a user upload
  const [threats, setThreats] = useState([])
  const [selectedId, setSelectedId] = useState(null)
  const [error, setError] = useState(null)

  useEffect(() => {
    getApp().then(setApp)
  }, [])

  const deps = uploaded?.dependencies ?? app?.dependencies

  useEffect(() => {
    if (!deps) return
    getThreats(deps).then((list) => {
      setThreats(list)
      setSelectedId(list[0]?.id ?? null)
    })
  }, [deps])

  async function handleUpload(file) {
    try {
      const text = await file.text()
      const json = JSON.parse(text)
      setUploaded({ name: json.name || file.name, file: file.name, dependencies: parseManifest(text) })
      setError(null)
    } catch {
      setError(`Couldn't read ${file.name}. Upload a valid package.json.`)
    }
  }

  if (!app) return <div className="grid min-h-screen place-items-center bg-slate-950 text-slate-500">Loading…</div>

  const selected = threats.find((t) => t.id === selectedId)

  return (
    <div className="min-h-screen bg-slate-950 text-slate-200">
      <Header
        appName={uploaded?.name ?? app.name}
        manifestName={uploaded?.file ?? app.manifest}
        depCount={Object.keys(deps).length}
        onUpload={handleUpload}
        onReset={uploaded ? () => setUploaded(null) : null}
        error={error}
      />

      <main className="mx-auto max-w-7xl space-y-6 px-6 py-6">
        {!uploaded && (
          <div className="rounded-lg border border-sky-500/30 bg-sky-500/5 px-4 py-2 text-sm text-sky-300">
            Demo: replaying the Sept 2025 npm hijack of <code>chalk</code> and <code>debug</code> against a sample crypto
            wallet app. Money and timing figures are illustrative.
          </div>
        )}

        <Summary threats={threats} />

        <div className="grid gap-6 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)]">
          <div className="space-y-6">
            <ThreatList threats={threats} selectedId={selectedId} onSelect={setSelectedId} />
            <AuditLog threats={threats} />
          </div>
          <ThreatDetail threat={selected} />
        </div>
      </main>
    </div>
  )
}
