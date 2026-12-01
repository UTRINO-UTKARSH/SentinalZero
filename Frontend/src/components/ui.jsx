// Shared dashboard primitives (dark theme, red = danger / primary, emerald = safe).

export function Card({ title, right, children, className = '', pad = true }) {
  return (
    <section className={`rounded-2xl border border-white/[0.07] bg-zinc-900/50 ${className}`}>
      {title && (
        <header className="flex items-center justify-between gap-3 border-b border-white/[0.07] px-5 py-3.5">
          <h2 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-zinc-400">{title}</h2>
          {right}
        </header>
      )}
      <div className={pad ? 'p-5' : ''}>{children}</div>
    </section>
  )
}

export function PageHeader({ title, subtitle, actions }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-white">{title}</h1>
        {subtitle && <p className="mt-1 max-w-2xl text-sm text-zinc-400">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

export function Button({ variant = 'primary', className = '', ...props }) {
  const styles = {
    primary: 'bg-red-600 text-white hover:bg-red-500 shadow-lg shadow-red-600/20',
    ghost: 'border border-white/10 bg-white/[0.03] text-zinc-200 hover:bg-white/[0.07]',
    subtle: 'text-zinc-400 hover:text-white',
  }
  return (
    <button
      className={`inline-flex items-center justify-center gap-2 rounded-full px-4 py-2 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-50 ${styles[variant]} ${className}`}
      {...props}
    />
  )
}

export function Stat({ label, value, sub, tone = 'default' }) {
  const color = { default: 'text-white', danger: 'text-red-400', safe: 'text-emerald-400', warn: 'text-amber-300' }[tone]
  return (
    <div className="rounded-2xl border border-white/[0.07] bg-zinc-900/50 p-4">
      <div className="text-[11px] font-semibold uppercase tracking-[0.12em] text-zinc-500">{label}</div>
      <div className={`mt-1.5 text-2xl font-bold ${color}`}>{value}</div>
      {sub && <div className="mt-0.5 text-xs text-zinc-500">{sub}</div>}
    </div>
  )
}

const SEVERITY = {
  critical: 'bg-red-500/15 text-red-400 ring-red-500/40',
  high: 'bg-orange-500/15 text-orange-300 ring-orange-500/40',
  medium: 'bg-amber-400/15 text-amber-300 ring-amber-400/40',
  low: 'bg-zinc-500/15 text-zinc-400 ring-zinc-500/40',
  unknown: 'bg-zinc-500/10 text-zinc-500 ring-zinc-600/40',
}

export function SeverityBadge({ level = 'unknown' }) {
  return (
    <span className={`rounded-md px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ring-1 ${SEVERITY[level] ?? SEVERITY.unknown}`}>
      {level === 'unknown' ? 'not rated' : level}
    </span>
  )
}

const VERDICT = {
  Verified: 'text-emerald-400',
  Contradicted: 'text-red-400',
  'Insufficient evidence': 'text-amber-300',
}

export function Verdict({ value }) {
  const icon = value === 'Verified' ? '✓' : value === 'Contradicted' ? '✕' : '?'
  return (
    <span className={`text-xs font-medium ${VERDICT[value]}`}>
      {icon} {value}
    </span>
  )
}

export function Tag({ children, tone = 'default' }) {
  const styles = {
    default: 'border-white/10 bg-white/[0.04] text-zinc-300',
    red: 'border-red-500/30 bg-red-500/10 text-red-300',
    green: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
    amber: 'border-amber-400/30 bg-amber-400/10 text-amber-200',
  }
  return <span className={`rounded-md border px-1.5 py-0.5 text-[11px] ${styles[tone]}`}>{children}</span>
}

export function Spinner({ className = 'h-4 w-4' }) {
  return <span className={`inline-block animate-spin rounded-full border-2 border-white/20 border-t-red-500 ${className}`} />
}

export function Empty({ icon = '◎', title, children }) {
  return (
    <div className="grid place-items-center rounded-2xl border border-dashed border-white/10 px-6 py-14 text-center">
      <div className="text-3xl text-zinc-600">{icon}</div>
      <div className="mt-3 font-semibold text-zinc-200">{title}</div>
      {children && <div className="mt-1 max-w-md text-sm text-zinc-500">{children}</div>}
    </div>
  )
}

export function CredibilityBar({ value }) {
  const color = value >= 0.8 ? 'bg-emerald-500' : value >= 0.5 ? 'bg-amber-400' : 'bg-red-500'
  return (
    <div className="flex items-center gap-2" title={`Source credibility ${Math.round(value * 100)}%`}>
      <div className="h-1 w-16 overflow-hidden rounded-full bg-white/10">
        <div className={`h-full rounded-full ${color}`} style={{ width: `${value * 100}%` }} />
      </div>
      <span className="text-[10px] tabular-nums text-zinc-500">{Math.round(value * 100)}%</span>
    </div>
  )
}

// Small inline icons (stroke-based, inherit currentColor)
const PATHS = {
  news: 'M4 5h13v14H6a2 2 0 0 1-2-2V5zm13 4h3v8a2 2 0 0 1-2 2M8 9h5M8 13h5M8 17h3',
  package: 'M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3zm0 0v18m8-13.5l-8 4.5-8-4.5',
  report: 'M12 3l8 3v6c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V6l8-3zm-3 9l2 2 4-4',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zm9 16l-4-4',
  home: 'M4 11l8-7 8 7v9h-5v-6H9v6H4v-9z',
  menu: 'M4 7h16M4 12h16M4 17h16',
  external: 'M14 4h6v6m0-6l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5',
  logout: 'M10 17l5-5-5-5m5 5H3m9-9h6a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-6',
  upload: 'M12 16V4m0 0l-4 4m4-4l4 4M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3',
  refresh: 'M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7',
  close: 'M6 6l12 12M18 6L6 18',
}

export function Icon({ name, className = 'h-4 w-4' }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d={PATHS[name]} />
    </svg>
  )
}
