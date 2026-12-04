// Dashboard shell: vertical sidebar + the active section (News, Package test, Vulnerability reports).
import { shownStatus } from '../lib/investigation'
import { useState } from 'react'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useClerk } from '@clerk/react'
import { Icon } from '../components/ui'
import BrandLogo from '../components/BrandLogo'
import { setWatch } from '../lib/watch'
import { useWorkspace, WorkspaceProvider } from '../lib/workspace'

export default function Dashboard() {
  return (
    <WorkspaceProvider>
      <Shell />
    </WorkspaceProvider>
  )
}

const NAV = [
  {
    section: 'Monitor',
    items: [{ to: 'news', label: 'News & signals', icon: 'news', hint: 'Community chatter and advisories' }],
  },
  {
    section: 'Analysis',
    items: [
      { to: 'packages', label: 'Package test', icon: 'package', hint: 'Check your dependencies' },
      { to: 'reports', label: 'Vulnerability reports', icon: 'report', hint: 'What affects you, and the fix' },
    ],
  },
]

function Shell() {
  const [open, setOpen] = useState(false)
  const { pathname } = useLocation()
  const [lastPath, setLastPath] = useState(pathname)
  // close the mobile drawer whenever the route changes
  if (lastPath !== pathname) {
    setLastPath(pathname)
    setOpen(false)
  }

  return (
    <div className="min-h-screen bg-[#08080a] text-zinc-200">
      {/* red glows and a faint dot grid */}
      <div className="sz-backdrop" />
      <div aria-hidden className="sz-progress" />

      {/* mobile top bar */}
      <div className="sticky top-0 z-30 flex items-center gap-3 border-b border-white/[0.07] bg-[#08080a]/90 px-4 py-3 backdrop-blur lg:hidden">
        <button onClick={() => setOpen(true)} className="rounded-lg p-1.5 text-zinc-300 hover:bg-white/5" aria-label="Open menu">
          <Icon name="menu" className="h-5 w-5" />
        </button>
        <Logo />
        <Link
          to="/"
          className="ml-auto flex items-center gap-1.5 rounded-full border border-white/10 px-3 py-1.5 text-xs font-medium text-zinc-300 hover:text-white"
        >
          <Icon name="home" className="h-3.5 w-3.5" /> Home
        </Link>
      </div>

      {open &&<div className="fixed inset-0 z-40 bg-black/60 lg:hidden" onClick={() => setOpen(false)} />}

      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-72 flex-col overflow-y-auto border-r border-white/[0.07] bg-gradient-to-b from-[#140b0e] via-[#0b0b0d] to-[#0b0b0d] transition-transform lg:inset-y-3 lg:left-3 lg:translate-x-0 lg:rounded-[2rem] lg:border lg:shadow-2xl lg:shadow-black/60 ${
          open ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <Sidebar />
      </aside>

      <main className="relative lg:pl-[19.5rem]">
        <div className="mx-auto max-w-7xl px-4 py-8 sm:px-8">
          <Outlet />
        </div>
      </main>
    </div>
  )
}

function Logo() {
  return <BrandLogo />
}

// Search from any dashboard page: opens News with the results (?q=…)
function SidebarSearch() {
  const navigate = useNavigate()
  const [q, setQ] = useState('')
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        if (!q.trim()) return
        navigate(`/dashboard/news?q=${encodeURIComponent(q.trim())}`)
        setQ('')
      }}
      className="mx-4 mb-4 flex items-center gap-2 rounded-full border border-white/10 bg-black/40 px-4 py-2 focus-within:border-red-500/50"
    >
      <Icon name="search" className="h-4 w-4 shrink-0 text-zinc-500" />
      <input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Search news, packages, CVEs…"
        aria-label="Search news, packages and CVEs"
        className="min-w-0 flex-1 bg-transparent text-sm text-white outline-none placeholder:text-zinc-500"
      />
    </form>
  )
}

// Your dependency list is a map of what an attacker could target: one click wipes it from this browser
// and stops the backend from watching it. (The alert history stays: it is tamper-evident by design.)
function ForgetButton() {
  const ws = useWorkspace()
  const [confirm, setConfirm] = useState(false)
  if (!ws.packages.length && !ws.scan) return null
  return confirm ? (
    <div className="mt-2 flex items-center gap-2 text-[11px]">
      <span className="text-zinc-400">Delete list, results and watch?</span>
      <button
        onClick={async () => {
          await setWatch({ enabled: false, packages: [] }).catch(() => {})
          ws.reset()
          setConfirm(false)
        }}
        className="font-semibold text-red-400 hover:text-red-300"
      >
        Yes
      </button>
      <button onClick={() => setConfirm(false)} className="text-zinc-500 hover:text-white">
        No
      </button>
    </div>
  ) : (
    <button onClick={() => setConfirm(true)} className="mt-2 text-[11px] text-zinc-500 hover:text-red-300">
      Forget my data
    </button>
  )
}

function Sidebar() {
  const ws = useWorkspace()
  const { signOut } = useClerk()
  const [loggingOut, setLoggingOut] = useState(false)
  const [logoutError, setLogoutError] = useState('')
  const vulnerable = ws.scan?.results.filter((r) => r.status === 'vulnerable').length ?? 0
  const early = (ws.alerts?.suspects ?? []).filter((s) => s.inStack && shownStatus(s) === 'early-warning').length

  return (
    <>
      <div className="px-5 pb-4 pt-5">
        <Logo />
      </div>

      <Link
        to="/"
        className="mx-4 mb-4 flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-sm font-medium text-zinc-300 transition hover:border-red-500/40 hover:bg-red-600/10 hover:text-white"
      >
        <span aria-hidden>←</span>
        <Icon name="home" className="h-4 w-4" />
        Back to home
      </Link>
      <Link
        to="/docs"
        className="mx-4 -mt-2 mb-4 flex items-center gap-2 rounded-xl px-3 py-1.5 text-sm text-zinc-400 transition hover:bg-white/[0.04] hover:text-white"
      >
        <span aria-hidden>📘</span>
        Docs &amp; how to use
      </Link>

      <SidebarSearch />

      {/* workspace card */}
      <div className="mx-4 rounded-2xl border border-red-500/20 bg-gradient-to-br from-red-600/15 to-transparent p-4">
        <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-zinc-500">Workspace</div>
        <div className="mt-1 truncate font-semibold text-white">{ws.appName}</div>
        <div className="mt-0.5 flex items-center justify-between text-xs text-zinc-500">
          <span>{ws.packages.length} packages</span>
          <NavLink to="packages" className="text-red-400 hover:text-red-300">
            Edit
          </NavLink>
        </div>
        <ForgetButton />
      </div>

      <nav className="mt-5 flex-1 space-y-6 px-3">
        {NAV.map((group) => (
          <div key={group.section}>
            <div className="px-3 pb-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-zinc-600">{group.section}</div>
            <ul className="space-y-1">
              {group.items.map((item) => (
                <li key={item.to}>
                  <NavLink
                    to={item.to}
                    className={({ isActive }) =>
                      `group flex items-start gap-3 rounded-2xl px-3 py-2.5 transition ${
                        isActive ? 'bg-gradient-to-r from-red-600/30 to-red-600/5 text-white shadow-lg shadow-red-900/30 ring-1 ring-red-500/40' : 'text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-100'
                      }`
                    }
                  >
                    {({ isActive }) => (
                      <>
                        <span className={`mt-0.5 ${isActive ? 'text-red-400' : 'text-zinc-500 group-hover:text-zinc-300'}`}>
                          <Icon name={item.icon} className="h-[18px] w-[18px]" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center justify-between text-sm font-medium">
                            {item.label}
                            {item.to === 'reports' && vulnerable > 0 && (
                              <span className="rounded-full bg-red-600 px-1.5 text-[10px] font-bold text-white">{vulnerable}</span>
                            )}
                            {item.to === 'packages' && early > 0 && (
                              <span className="rounded-full bg-red-600 px-1.5 text-[10px] font-bold text-white" title="Early warnings from community news">
                                ⚠ {early}
                              </span>
                            )}
                          </span>
                          <span className="block text-[11px] text-zinc-500">{item.hint}</span>
                        </span>
                      </>
                    )}
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>

      <div className="space-y-3 border-t border-white/[0.07] p-4">
        <div className="flex items-center gap-2 text-xs text-zinc-400">
          <span className="relative flex h-2 w-2">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
          </span>
          Live sources: OSV · GitHub · Hacker News
        </div>
        {logoutError && <p role="alert" className="text-xs text-red-400">{logoutError}</p>}
        <button
          type="button"
          disabled={loggingOut}
          onClick={async () => {
            setLoggingOut(true)
            setLogoutError('')
            try {
              await signOut({ redirectUrl: '/' })
            } catch {
              setLogoutError('Unable to log out. Please try again.')
              setLoggingOut(false)
            }
          }}
          className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-sm font-medium text-zinc-400 transition hover:bg-white/[0.04] hover:text-white disabled:cursor-wait disabled:opacity-60"
        >
          <Icon name="logout" className="h-4 w-4" />
          {loggingOut ? 'Logging out…' : 'Log out'}
        </button>
      </div>
    </>
  )
}
