import { Card, SeverityBadge, Verdict } from './ui'
import { inrRange } from '../lib/format'

export default function ThreatList({ threats, selectedId, onSelect }) {
  return (
    <Card title="Threats ranked for your stack" right={<span className="text-xs text-slate-500">by risk to you</span>}>
      <ul className="-m-2 space-y-1">
        {threats.map((t) => {
          const active = t.id === selectedId
          return (
            <li key={t.id}>
              <button
                onClick={() => onSelect(t.id)}
                className={`w-full rounded-lg p-3 text-left transition ${
                  active ? 'bg-slate-800 ring-1 ring-emerald-500/50' : 'hover:bg-slate-800/50'
                } ${t.exposed ? '' : 'opacity-60'}`}
              >
                <div className="flex items-center gap-2">
                  <SeverityBadge level={t.severity} />
                  <span className="font-mono text-[11px] text-slate-500">{t.id}</span>
                  <span className="ml-auto text-sm font-semibold text-slate-200">{inrRange(t.moneyAtRisk)}</span>
                </div>
                <div className="mt-1.5 text-sm font-medium text-slate-100">{t.title}</div>
                <div className="mt-1 flex items-center gap-3 text-xs text-slate-500">
                  <span>{t.exposed ? `In ${t.service}` : 'Not in your stack'}</span>
                  {t.cvss != null && <span>CVSS {t.cvss}</span>}
                  <span className="ml-auto">
                    <Verdict value={t.verdict} />
                  </span>
                </div>
              </button>
            </li>
          )
        })}
      </ul>
    </Card>
  )
}
