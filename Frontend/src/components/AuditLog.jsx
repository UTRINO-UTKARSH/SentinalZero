import { useEffect, useState } from 'react'
import { Card } from './ui'
import { buildChain } from '../lib/audit'

// Builds the hash chain from each threat's agent outputs and verdict.
export default function AuditLog({ threats }) {
  const [chain, setChain] = useState([])

  useEffect(() => {
    let alive = true
    const events = threats
      .filter((t) => t.exposed)
      .flatMap((t) => [
        { investigation: t.id, agent: 'Verifier', action: `Verdict: ${t.verdict}` },
        { investigation: t.id, agent: 'Responder', action: 'Remediation proposed' },
      ])
    buildChain(events).then((c) => alive && setChain(c))
    return () => {
      alive = false
    }
  }, [threats])

  return (
    <Card title="Audit log" right={<span className="text-xs text-slate-500">SHA-256 hash chain</span>}>
      <ol className="space-y-2">
        {chain.map((e, i) => (
          <li key={e.hash} className="rounded-lg border border-slate-800 bg-slate-950/50 p-2.5">
            <div className="flex items-center gap-2 text-xs">
              <span className="text-slate-600">#{i + 1}</span>
              <span className="font-mono text-slate-400">{e.investigation}</span>
              <span className="ml-auto text-slate-500">{e.agent}</span>
            </div>
            <div className="mt-0.5 text-sm text-slate-200">{e.action}</div>
            <div className="mt-1 truncate font-mono text-[10px] text-slate-600" title={e.hash}>
              {e.hash}
            </div>
          </li>
        ))}
        {chain.length === 0 && <li className="text-sm text-slate-500">No investigations yet.</li>}
      </ol>
    </Card>
  )
}
