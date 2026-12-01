// Sign-in / sign-up page: SentinalZero branding on the left, the Clerk form on the right.
/* eslint-disable react-refresh/only-export-components -- the Clerk theme lives next to the page it styles */
import { Link } from 'react-router-dom'

export const RED = '#e11d2e'

// Clerk's form, restyled to match the dashboard (black, red accent)
export const clerkAppearance = {
  variables: {
    colorPrimary: RED,
    colorBackground: '#0e0e12',
    colorText: '#f4f4f5',
    colorTextSecondary: '#a1a1aa',
    colorInputBackground: '#16161c',
    colorInputText: '#ffffff',
    colorNeutral: '#d4d4d8',
    colorDanger: '#f87171',
    borderRadius: '10px',
    fontFamily: 'inherit',
    fontSize: '14px',
  },
  elements: {
    rootBox: { width: '100%' },
    cardBox: { width: '100%', boxShadow: 'none', border: 'none', background: 'transparent' },
    card: { background: 'transparent', boxShadow: 'none', border: 'none', padding: '8px 4px' },
    header: { alignItems: 'flex-start', textAlign: 'left' },
    headerTitle: { color: '#ffffff', fontSize: '22px', fontWeight: '700' },
    headerSubtitle: { color: '#a1a1aa' },
    logoBox: { display: 'none' },
    socialButtonsBlockButton: { background: '#16161c', border: '1px solid rgba(255,255,255,0.1)', color: '#f4f4f5', height: '42px' },
    socialButtonsBlockButtonText: { color: '#f4f4f5', fontWeight: '500' },
    dividerLine: { background: 'rgba(255,255,255,0.08)' },
    dividerText: { color: '#71717a' },
    formFieldLabel: { color: '#d4d4d8', fontWeight: '500' },
    formFieldInput: { background: '#16161c', border: '1px solid rgba(255,255,255,0.12)', color: '#ffffff', height: '42px' },
    formFieldInputShowPasswordButton: { color: '#a1a1aa' },
    formFieldAction: { color: '#f87171' },
    formButtonPrimary: {
      background: RED,
      color: '#ffffff',
      fontWeight: '600',
      height: '42px',
      textTransform: 'none',
      boxShadow: '0 8px 24px rgba(225,29,46,0.25)',
      '&:hover': { background: '#ef4444' },
    },
    footer: { background: 'transparent', borderTop: '1px solid rgba(255,255,255,0.06)' },
    footerActionText: { color: '#a1a1aa' },
    footerActionLink: { color: '#f87171', fontWeight: '600' },
    identityPreview: { background: '#16161c', border: '1px solid rgba(255,255,255,0.1)' },
    identityPreviewText: { color: '#ffffff' },
    identityPreviewEditButton: { color: '#f87171' },
    otpCodeFieldInput: { background: '#16161c', border: '1px solid rgba(255,255,255,0.12)', color: '#ffffff' },
    alertText: { color: '#fca5a5' },
  },
}

const POINTS = [
  { icon: '⚡', title: 'Early warnings', text: 'Hijacked packages flagged from GitHub, X, Reddit and news — before official databases list them.' },
  { icon: '🎯', title: 'Fix only what is affected', text: 'The CLI changes just the lines that use a vulnerable package, and asks first.' },
  { icon: '📊', title: 'Your reports, your account', text: 'Every scan and CLI fix report saved to your private dashboard.' },
]

function Logo() {
  return (
    <Link to="/" className="flex items-center gap-2.5 font-bold text-white">
      <span className="grid h-9 w-9 place-items-center rounded-full bg-red-600 shadow-[0_0_24px_rgba(225,29,46,0.45)]">
        <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="none" stroke="white" strokeWidth="2.2">
          <path d="M12 3l8 3v6c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V6l8-3z" />
          <path d="M8 12h2l1.5-3 2 6 1.5-3h1" />
        </svg>
      </span>
      <span className="text-lg">
        sentinal<span className="text-red-500">zero</span>
      </span>
    </Link>
  )
}

export default function AuthLayout({ mode = 'sign-in', children }) {
  return (
    <main className="relative min-h-screen overflow-hidden bg-[#060608] text-zinc-200">
      {/* background */}
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_20%_10%,rgba(225,29,46,0.16),transparent_50%),radial-gradient(ellipse_at_90%_90%,rgba(225,29,46,0.08),transparent_45%)]" />
      <div className="pointer-events-none absolute inset-0 opacity-[0.07] [background-image:linear-gradient(rgba(255,255,255,0.6)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.6)_1px,transparent_1px)] [background-size:44px_44px] [mask-image:radial-gradient(ellipse_at_center,black,transparent_75%)]" />

      <div className="relative mx-auto grid min-h-screen w-full max-w-6xl items-center gap-10 px-5 py-10 lg:grid-cols-[1.05fr_1fr] lg:gap-16 lg:px-10">
        {/* left: brand + value */}
        <section className="hidden lg:block">
          <Logo />
          <h1 className="mt-10 text-4xl font-bold leading-tight text-white xl:text-5xl">
            See the attack coming.
            <br />
            <span className="text-red-500">Fix only what it touches.</span>
          </h1>
          <p className="mt-4 max-w-md text-[15px] leading-relaxed text-zinc-400">
            Supply-chain security for fintech and crypto apps — from first warning to a reviewed fix.
          </p>
          <ul className="mt-10 space-y-5">
            {POINTS.map((p) => (
              <li key={p.title} className="flex max-w-md gap-4">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-red-500/20 bg-red-500/10 text-lg">{p.icon}</span>
                <div>
                  <div className="font-semibold text-white">{p.title}</div>
                  <div className="text-sm leading-relaxed text-zinc-400">{p.text}</div>
                </div>
              </li>
            ))}
          </ul>
          <div className="mt-10 max-w-md rounded-xl border border-white/[0.07] bg-black/50 p-4 font-mono text-[13px] leading-relaxed">
            <div className="text-zinc-500">$ sentinalzero</div>
            <div className="text-zinc-300">
              <span className="text-red-400">[ 80] HIGH</span> lodash@4.17.20 → 4.18.0
            </div>
            <div className="text-zinc-300">
              <span className="text-amber-300">[ 44] MED </span> pyyaml@5.3 → 5.4
            </div>
            <div className="text-emerald-400">✓ Report saved to your dashboard</div>
          </div>
        </section>

        {/* right: the form */}
        <section className="mx-auto w-full max-w-[440px]">
          <div className="mb-8 flex justify-center lg:hidden">
            <Logo />
          </div>
          <div className="rounded-2xl border border-white/[0.08] bg-[#0e0e12]/90 p-5 shadow-[0_30px_80px_rgba(0,0,0,0.6)] backdrop-blur sm:p-7">
            <div className="mb-2 flex rounded-lg bg-white/[0.04] p-1 text-sm">
              <Link to="/sign-in" className={`flex-1 rounded-md py-1.5 text-center font-medium transition ${mode === 'sign-in' ? 'bg-red-600 text-white' : 'text-zinc-400 hover:text-white'}`}>
                Log in
              </Link>
              <Link to="/sign-up" className={`flex-1 rounded-md py-1.5 text-center font-medium transition ${mode === 'sign-up' ? 'bg-red-600 text-white' : 'text-zinc-400 hover:text-white'}`}>
                Create account
              </Link>
            </div>
            {children}
          </div>
          <p className="mt-6 text-center text-xs text-zinc-500">
            <Link to="/" className="hover:text-zinc-300">← Back to home</Link>
            <span className="mx-2">·</span>
            <Link to="/docs" className="hover:text-zinc-300">Docs</Link>
          </p>
        </section>
      </div>
    </main>
  )
}
