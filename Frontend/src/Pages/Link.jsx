// /link?code=ABCD-EFGH — approve a `sentinalzero login` from the terminal.
// Not signed in -> Clerk sign-in, then straight back here.
import { RedirectToSignIn, useAuth, useUser } from '@clerk/react'
import { useEffect, useState } from 'react'
import { Link as RouterLink, useSearchParams } from 'react-router-dom'
import BrandLogo from '../components/BrandLogo'
import { apiGet, apiPost } from '../lib/backend'

export default function LinkPage() {
  const { isLoaded, isSignedIn } = useAuth()
  if (!isLoaded) return <Shell><p className="text-sm text-zinc-400">Loading…</p></Shell>
  if (!isSignedIn) return <RedirectToSignIn />
  return <Approve />
}

function Approve() {
  const [params] = useSearchParams()
  const code = (params.get('code') ?? '').toUpperCase()
  const { user } = useUser()
  const email = user?.primaryEmailAddress?.emailAddress
  const [device, setDevice] = useState(null)
  const valid = /^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(code)
  const [state, setState] = useState(valid ? 'loading' : 'error') // loading | ready | busy | approved | denied | error
  const [error, setError] = useState(valid ? '' : 'This link has no valid code. Run `sentinalzero login` in your terminal again.')

  useEffect(() => {
    if (!valid) return
    // the auth bridge attaches the Clerk token; give it a moment on first load
    const t = setTimeout(() => {
      apiGet(`/api/auth/device?code=${encodeURIComponent(code)}`)
        .then((d) => {
          setDevice(d)
          setState('ready')
        })
        .catch((e) => {
          setState('error')
          setError(e.message)
        })
    }, 300)
    return () => clearTimeout(t)
  }, [code, valid])

  const answer = async (approve) => {
    setState('busy')
    try {
      await apiPost('/api/auth/device/approve', { userCode: code, approve })
      setState(approve ? 'approved' : 'denied')
    } catch (e) {
      setState('error')
      setError(e.message)
    }
  }

  return (
    <Shell>
      {state === 'approved' ? (
        <Done icon="✓" tone="emerald" title="Terminal connected">
          Go back to your terminal — it's now logged in as <b className="text-white">{email}</b>. You can close this tab.
        </Done>
      ) : state === 'denied' ? (
        <Done icon="✕" tone="red" title="Login denied">
          The terminal was not given access. You can close this tab.
        </Done>
      ) : state === 'error' ? (
        <Done icon="!" tone="amber" title="Can't connect this terminal">
          {error}
        </Done>
      ) : (
        <>
          <h1 className="text-xl font-bold text-white">Connect the SentinalZero CLI</h1>
          <p className="mt-1 text-sm text-zinc-400">
            A terminal{device?.name ? <> on <b className="text-zinc-200">{device.name}</b></> : ''} wants to use your account
            {email ? <> (<span className="text-zinc-200">{email}</span>)</> : ''}.
          </p>

          <div className="mt-6 rounded-xl border border-white/10 bg-black/50 p-4 text-center">
            <div className="text-xs uppercase tracking-wider text-zinc-500">Check this matches your terminal</div>
            <div className="mt-2 font-mono text-3xl font-bold tracking-[0.2em] text-white">{code}</div>
          </div>

          <ul className="mt-5 space-y-1.5 text-sm text-zinc-400">
            <li>✓ Upload fix reports to your dashboard</li>
            <li>✓ Use SentinalZero AI without a Groq key</li>
            <li className="text-zinc-500">You can sign it out any time from the terminal with <code className="text-emerald-300">sentinalzero logout</code>.</li>
          </ul>

          <div className="mt-6 flex gap-3">
            <button
              onClick={() => answer(true)}
              disabled={state !== 'ready'}
              className="flex-1 rounded-lg bg-red-600 py-2.5 text-sm font-semibold text-white shadow-[0_8px_24px_rgba(225,29,46,0.25)] transition hover:bg-red-500 disabled:opacity-50"
            >
              {state === 'busy' ? 'Connecting…' : state === 'loading' ? 'Checking code…' : 'Approve'}
            </button>
            <button
              onClick={() => answer(false)}
              disabled={state !== 'ready'}
              className="rounded-lg border border-white/10 px-5 py-2.5 text-sm text-zinc-300 transition hover:bg-white/5 disabled:opacity-50"
            >
              Deny
            </button>
          </div>
          <p className="mt-4 text-xs text-zinc-500">Only approve if you just ran <code>sentinalzero login</code> yourself.</p>
        </>
      )}
    </Shell>
  )
}

function Shell({ children }) {
  return (
    <main className="relative grid min-h-screen place-items-center bg-[#060608] px-5 text-zinc-200">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_50%_0%,rgba(225,29,46,0.14),transparent_55%)]" />
      <div className="relative w-full max-w-md">
        <div className="mb-8 flex justify-center">
          <BrandLogo />
        </div>
        <div className="rounded-[2rem] border border-white/[0.08] bg-[#0e0e12]/90 p-6 shadow-[0_30px_80px_rgba(0,0,0,0.6)] sm:p-7">{children}</div>
        <p className="mt-6 text-center text-xs text-zinc-500">
          <RouterLink to="/dashboard" className="hover:text-zinc-300">Go to dashboard</RouterLink>
        </p>
      </div>
    </main>
  )
}

function Done({ icon, tone, title, children }) {
  const c = { emerald: 'bg-emerald-500/15 text-emerald-300', red: 'bg-red-500/15 text-red-300', amber: 'bg-amber-400/15 text-amber-200' }[tone]
  return (
    <div className="text-center">
      <div className={`mx-auto grid h-12 w-12 place-items-center rounded-full text-xl font-bold ${c}`}>{icon}</div>
      <h1 className="mt-4 text-xl font-bold text-white">{title}</h1>
      <p className="mt-2 text-sm leading-relaxed text-zinc-400">{children}</p>
    </div>
  )
}
