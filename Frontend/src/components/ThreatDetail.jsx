import { useState } from 'react'
import AgentPipeline from './AgentPipeline'
import { Card, SeverityBadge, Tag, Verdict } from './ui'
import { fmtTime, inrRange, leadTime } from '../lib/format'

export default function ThreatDetail({ threat }) {
  if (!threat) return null
  const lead = leadTime(threat.timeline)

  return (
    <Card>
      <div className="flex flex-wrap items-center gap-2">
        <SeverityBadge level={threat.severity} />
        <span className="text-xs text-slate-500">{threat.kind}</span>
        {threat.ids.map((id) => (
          <Tag key={id}>{id}</Tag>
        ))}
        <span className="ml-auto">
          <Verdict value={threat.verdict} />
        </span>
      </div>
      <h2 className="mt-3 text-xl font-semibold text-white">{threat.title}</h2>

      <div className="mt-4 grid gap-3 sm:grid-cols-4">
        <Metric label="Money at risk" value={inrRange(threat.moneyAtRisk)} strong />
        <Metric label="Service" value={threat.exposed ? threat.service : 'Not exposed'} />
        <Metric label="CVSS / EPSS" value={`${threat.cvss ?? '—'} / ${threat.epss != null ? `${Math.round(threat.epss * 100)}%` : '—'}`} />
        <Metric label="Exploited (KEV)" value={threat.kev ? 'Yes' : 'No'} />
      </div>

      <p className="mt-3 text-sm text-slate-400">
        <span className="text-slate-300">Exploit evidence:</span> {threat.exploit}
      </p>

      {threat.hits.length > 0 && (
        <div className="mt-4 rounded-lg border border-slate-800 bg-slate-950/50 p-3">
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">Affected in your manifest</h3>
          <div className="space-y-1 font-mono text-sm">
            {threat.hits.map((p) => (
              <div key={p.name} className="flex gap-2">
                <span className="text-slate-200">{p.name}</span>
                <span className="text-red-400">@{p.installed}</span>
                <span className="text-slate-600">→</span>
                <span className="text-emerald-400">{p.fixed}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {threat.compliance.length > 0 && (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <span className="text-xs text-slate-500">Compliance impact if unpatched:</span>
          {threat.compliance.map((c) => (
            <span key={c} className="rounded bg-violet-500/15 px-2 py-0.5 text-xs text-violet-300 ring-1 ring-violet-500/30">
              {c}
            </span>
          ))}
        </div>
      )}

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <AgentPipeline key={threat.id} outputs={threat.agents} />
        <Timeline events={threat.timeline} lead={lead} />
      </div>

      <Sources sources={threat.sources} />
      <Remediation plan={threat.remediation} />
    </Card>
  )
}

function Metric({ label, value, strong }) {
  return (
    <div className="rounded-lg border border-slate-800 bg-slate-950/50 p-3">
      <div className="text-[11px] uppercase tracking-wider text-slate-500">{label}</div>
      <div className={`mt-1 font-semibold ${strong ? 'text-red-300' : 'text-slate-100'}`}>{value}</div>
    </div>
  )
}

function Timeline({ events, lead }) {
  return (
    <div>
      <h3 className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-400">Timeline</h3>
      {lead && (
        <div className="mb-3 rounded-lg bg-emerald-500/10 px-3 py-2 text-sm text-emerald-300 ring-1 ring-emerald-500/30">
          SentinalZero flagged this <strong>{lead}</strong> before the official advisory.
        </div>
      )}
      <ol className="relative ml-2 border-l border-slate-800">
        {events.map((e) => (
          <li key={e.t + e.label} className="mb-4 ml-4">
            <span
              className={`absolute -left-[5px] mt-1.5 h-2.5 w-2.5 rounded-full ${
                e.ours ? 'bg-emerald-400 ring-4 ring-emerald-400/20' : e.official ? 'bg-sky-400' : 'bg-slate-600'
              }`}
            />
            <div className="text-xs text-slate-500">{fmtTime(e.t)}</div>
            <div className={`text-sm ${e.ours ? 'font-semibold text-emerald-300' : 'text-slate-200'}`}>{e.label}</div>
            <div className="text-xs text-slate-500">{e.who}</div>
          </li>
        ))}
      </ol>
    </div>
  )
}

function Sources({ sources }) {
  return (
    <div className="mt-6">
      <h3 className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-400">Evidence & source credibility</h3>
      <ul className="space-y-2">
        {sources.map((s) => {
          const bad = s.status === 'contradicts'
          return (
            <li
              key={s.host + s.claim}
              className={`rounded-lg border p-3 ${bad ? 'border-red-500/40 bg-red-500/5' : 'border-slate-800 bg-slate-950/50'}`}
            >
              <div className="flex items-center gap-2 text-xs">
                <span className="font-medium text-slate-300">{s.type}</span>
                <span className="text-slate-500">{s.host}</span>
                <span className={`ml-auto font-medium ${bad ? 'text-red-400' : 'text-emerald-400'}`}>
                  {bad ? '✕ Contradicted' : '✓ Supports'}
                </span>
              </div>
              <div className="mt-1 text-sm text-slate-200">{s.claim}</div>
              <div className="mt-2 flex items-center gap-2">
                <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-800">
                  <div
                    className={`h-full rounded-full ${s.credibility >= 0.8 ? 'bg-emerald-500' : s.credibility >= 0.5 ? 'bg-amber-400' : 'bg-red-500'}`}
                    style={{ width: `${s.credibility * 100}%` }}
                  />
                </div>
                <span className="w-24 text-right text-xs text-slate-400">credibility {Math.round(s.credibility * 100)}%</span>
              </div>
              {s.note && <div className="mt-2 text-xs text-red-300">{s.note}</div>}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

function Remediation({ plan }) {
  const [copied, setCopied] = useState(false)
  const script = plan.commands.join('\n')

  return (
    <div className="mt-6">
      <h3 className="mb-1 text-xs font-semibold uppercase tracking-wider text-slate-400">Recommended fix</h3>
      <p className="mb-3 text-xs text-slate-500">Proposal only. SentinalZero never changes production automatically.</p>
      <p className="text-sm text-slate-200">{plan.summary}</p>
      {plan.commands.length > 0 && (
        <div className="relative mt-3">
          <pre className="overflow-x-auto rounded-lg border border-slate-800 bg-black/60 p-3 font-mono text-sm text-emerald-300">
            {plan.commands.map((c) => `$ ${c}`).join('\n')}
          </pre>
          <button
            onClick={() => {
              navigator.clipboard.writeText(script)
              setCopied(true)
              setTimeout(() => setCopied(false), 1500)
            }}
            className="absolute right-2 top-2 rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-xs text-slate-300 hover:text-white"
          >
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
      )}
      {plan.steps.length > 0 && (
        <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-slate-300">
          {plan.steps.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ul>
      )}
    </div>
  )
}
