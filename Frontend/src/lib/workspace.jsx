// The user's workspace: app name, the packages they monitor, the app's risk profile, the latest package-test
// result, and early-warning alerts from the AI news filter. Shared by every dashboard page.
// Saved in this browser's localStorage; "Forget my data" in the sidebar wipes it (and the backend watch list).
import { createContext, useContext, useEffect, useMemo, useState } from 'react'
import { pkgKey, resultKey } from './packages'

const KEY = 'sz.workspace.v1'

// A fresh workspace: no packages until the user adds their own.
// profile: what the app handles + value at risk, used for priority and money-at-risk estimates
const EMPTY = { appName: 'My app', packages: [], scan: null, alerts: null, profile: { handles: [], valueAtRisk: null, currency: 'INR' } }

function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY))
    // older versions pre-filled a demo app ("VaultPay Wallet"); start clean instead
    if (saved?.packages && saved.appName !== 'VaultPay Wallet') return { ...EMPTY, ...saved, profile: { ...EMPTY.profile, ...saved.profile } }
  } catch {
    /* corrupted storage: start empty */
  }
  return { ...EMPTY }
}

const Ctx = createContext(null)

export function WorkspaceProvider({ children }) {
  const [ws, setWs] = useState(load)

  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(ws))
    } catch {
      // results for a very large lockfile can exceed the browser's storage quota: keep the list, not the result
      localStorage.setItem(KEY, JSON.stringify({ ...ws, scan: null }))
    }
  }, [ws])

  // setters never change identity, so pages can safely call them from effects
  const actions = useMemo(
    () => ({
      setAppName: (appName) => setWs((w) => ({ ...w, appName })),
      // keep test results only for packages that are still in the list
      setPackages: (packages) =>
        setWs((w) => {
          if (!w.scan) return { ...w, packages }
          const keep = new Set(packages.map(pkgKey))
          const results = w.scan.results.filter((r) => keep.has(resultKey(r)))
          return { ...w, packages, scan: results.length ? { ...w.scan, results } : null }
        }),
      setScan: (scan) => setWs((w) => ({ ...w, scan })),
      // keep a finished review's verdict on its suspect, so every screen shows it
      setInvestigation: (result) =>
        setWs((w) => {
          const old = w.alerts?.suspects.find((s) => s.investigation?.id === result.id)?.investigation
          if (!old || (old.state === result.state && old.status === result.status)) return w
          const suspects = w.alerts.suspects.map((s) => (s.investigation?.id === result.id ? { ...s, investigation: result } : s))
          return { ...w, alerts: { ...w.alerts, suspects } }
        }),
      setProfile: (profile) => setWs((w) => ({ ...w, profile: { ...w.profile, ...profile } })),
      // alerts: { scannedAt, suspects: [...], model } from the AI news filter
      setAlerts: (alerts) => setWs((w) => ({ ...w, alerts })),
      // "Forget my data": wipe everything this browser stored
      reset: () => {
        localStorage.setItem(KEY, JSON.stringify(EMPTY))
        setWs({ ...EMPTY })
      },
    }),
    [],
  )

  const value = useMemo(() => ({ ...ws, ...actions }), [ws, actions])
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

// eslint-disable-next-line react-refresh/only-export-components
export function useWorkspace() {
  return useContext(Ctx)
}

// The alert (if any) for one package in the stack
// eslint-disable-next-line react-refresh/only-export-components
export function alertFor(alerts, pkg) {
  return alerts?.suspects?.find((s) => s.inStack && s.ecosystem === pkg.ecosystem && s.name.toLowerCase() === pkg.name.toLowerCase()) ?? null
}
