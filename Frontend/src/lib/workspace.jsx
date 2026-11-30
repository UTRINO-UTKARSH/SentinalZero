// The user's workspace: app name, the packages they monitor, the latest package-test result,
// and early-warning alerts from the AI news filter. Shared by every dashboard page, saved in localStorage.
import { createContext, useContext, useEffect, useMemo, useState } from 'react'

const KEY = 'sz.workspace.v1'

// A fresh workspace: no packages until the user adds their own
const EMPTY = { appName: 'My app', packages: [], scan: null, alerts: null }

function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY))
    // older versions pre-filled a demo app ("VaultPay Wallet"); start clean instead
    if (saved?.packages && saved.appName !== 'VaultPay Wallet') return { ...EMPTY, ...saved }
  } catch {
    /* corrupted storage: start empty */
  }
  return { ...EMPTY }
}

const Ctx = createContext(null)

export function WorkspaceProvider({ children }) {
  const [ws, setWs] = useState(load)

  useEffect(() => {
    localStorage.setItem(KEY, JSON.stringify(ws))
  }, [ws])

  // setters never change identity, so pages can safely call them from effects
  const actions = useMemo(
    () => ({
      setAppName: (appName) => setWs((w) => ({ ...w, appName })),
      // keep test results only for packages that are still in the list with the same version
      setPackages: (packages) =>
        setWs((w) => {
          if (!w.scan) return { ...w, packages }
          const results = w.scan.results.filter((r) =>
            packages.some(
              (p) => p.name === r.name && p.ecosystem === r.ecosystem && (r.versionFrom === 'latest' ? !p.version : p.version === r.version),
            ),
          )
          return { ...w, packages, scan: results.length ? { ...w.scan, results } : null }
        }),
      setScan: (scan) => setWs((w) => ({ ...w, scan })),
      // alerts: { scannedAt, suspects: [...], model } from the AI news filter
      setAlerts: (alerts) => setWs((w) => ({ ...w, alerts })),
      reset: () => setWs({ ...EMPTY }),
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
