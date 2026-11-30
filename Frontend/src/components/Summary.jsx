import { inr, leadTime } from '../lib/format'

export default function Summary({ threats }) {
  const exposed = threats.filter((t) => t.exposed)
  const low = exposed.reduce((s, t) => s + t.moneyAtRisk.low, 0)
  const high = exposed.reduce((s, t) => s + t.moneyAtRisk.high, 0)
  const critical = exposed.filter((t) => t.severity === 'critical').length
  const lead = threats.map((t) => leadTime(t.timeline)).find(Boolean)

  return (
    <div className="grid gap-4 md:grid-cols-4">
      <div className="rounded-xl border border-red-500/30 bg-gradient-to-br from-red-500/15 to-slate-900 p-5 md:col-span-2">
        <div className="text-xs font-semibold uppercase tracking-wider text-red-300/80">Total money at risk</div>
        <div className="mt-2 text-4xl font-bold tracking-tight text-white">
          {high ? `${inr(low)} – ${inr(high)}` : '₹0'}
        </div>
        <div className="mt-1 text-sm text-slate-400">Breach cost + regulatory fines + downtime, across exposed services</div>
      </div>
      <Stat label="Threats affecting you" value={exposed.length} sub={`${critical} critical · ${threats.length} tracked`} />
      <Stat
        label="Early warning"
        value={lead ?? '—'}
        sub={lead ? 'ahead of the official advisory' : 'no early signals yet'}
        accent
      />
    </div>
  )
}

function Stat({ label, value, sub, accent }) {
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
      <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">{label}</div>
      <div className={`mt-2 text-3xl font-bold ${accent ? 'text-emerald-400' : 'text-white'}`}>{value}</div>
      <div className="mt-1 text-sm text-slate-500">{sub}</div>
    </div>
  )
}
