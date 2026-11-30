// The user's workspace: app name, the packages they monitor, and the latest package-test result.
// Shared by every dashboard page and saved in localStorage.
import { createContext, useContext, useEffect, useState } from 'react'
import { DEMO_WORKSPACE } from '../data/demo'

const KEY = 'sz.workspace.v1'

function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY))
    if (saved?.packages) return saved
  } catch {
    /* corrupted storage: fall back to the demo */
  }
  return DEMO_WORKSPACE
}

const Ctx = createContext(null)

export function WorkspaceProvider({ children }) {
  const [ws, setWs] = useState(load)

  useEffect(() => {
    localStorage.setItem(KEY, JSON.stringify(ws))
  }, [ws])

  const api = {
    ...ws,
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
    reset: () => setWs(DEMO_WORKSPACE),
  }
  return <Ctx.Provider value={api}>{children}</Ctx.Provider>
}

// eslint-disable-next-line react-refresh/only-export-components
export function useWorkspace() {
  return useContext(Ctx)
}
