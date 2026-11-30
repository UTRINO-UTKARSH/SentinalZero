export function Card({ title, right, children, className = '' }) {
  return (
    <section className={`rounded-xl border border-slate-800 bg-slate-900/60 ${className}`}>
      {title && (
        <header className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">{title}</h2>
          {right}
        </header>
      )}
      <div className="p-4">{children}</div>
    </section>
  )
}

const SEVERITY = {
  critical: 'bg-red-500/15 text-red-400 ring-red-500/40',
  high: 'bg-orange-500/15 text-orange-300 ring-orange-500/40',
  medium: 'bg-amber-400/15 text-amber-300 ring-amber-400/40',
  low: 'bg-slate-500/15 text-slate-400 ring-slate-500/40',
}

export function SeverityBadge({ level }) {
  return (
    <span className={`rounded-md px-2 py-0.5 text-[11px] font-semibold uppercase ring-1 ${SEVERITY[level]}`}>
      {level}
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

export function Tag({ children }) {
  return (
    <span className="rounded border border-slate-700 bg-slate-800/60 px-1.5 py-0.5 font-mono text-[11px] text-slate-300">
      {children}
    </span>
  )
}
