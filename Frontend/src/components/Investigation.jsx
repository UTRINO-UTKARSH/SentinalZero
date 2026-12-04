// The parliament's work on one early warning. Polls while the review is queued or running.
import { useEffect, useState } from 'react'
import { apiGet } from '../lib/backend'
import { INVESTIGATION_STATUS, seatName } from '../lib/investigation'
import { useWorkspace } from '../lib/workspace'
import { Spinner, Tag } from './ui'

function useInvestigation(id) {
  const [state, setState] = useState({ inv: null, error: null })
  useEffect(() => {
    let alive = true
    let timer
    const poll = () =>
      apiGet(`/api/investigations?ids=${encodeURIComponent(id)}`).then(
        (r) => {
          if (!alive) return
          const inv = r.investigations[0] ?? null
          setState({ inv, error: inv ? null : 'This investigation is no longer stored.' })
          if (inv && (inv.state === 'queued' || inv.state === 'running')) timer = setTimeout(poll, 15_000)
        },
        (e) => alive && setState((s) => ({ ...s, error: e.message })),
      )
    poll()
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [id])
  return state
}

const Points = ({ title, items }) =>
  items?.length ? (
    <div>
      <p className="text-zinc-400">{title}</p>
      <ul className="list-disc pl-4">
        {items.map((t, i) => (
          <li key={i}>{t}</li>
        ))}
      </ul>
    </div>
  ) : null

export default function Investigation({ id }) {
  const { inv, error } = useInvestigation(id)
  const { setInvestigation } = useWorkspace()
  useEffect(() => {
    if (inv) setInvestigation({ id: inv.id, state: inv.state, status: inv.status })
  }, [inv, setInvestigation])
  if (error) return <p className="mt-2 text-xs text-amber-300/80">Review status unavailable: {error}</p>
  if (!inv) return null
  if (inv.state !== 'done') {
    const running = inv.state === 'queued' || inv.state === 'running'
    return (
      <p className="mt-2 flex items-center gap-2 text-xs text-zinc-400">
        {running && <Spinner className="h-3 w-3" />}
        {running ? 'AI parliament is reviewing this. It can take several minutes.' : 'The review did not finish. Scan again to retry.'}
      </p>
    )
  }
  const st = INVESTIGATION_STATUS[inv.status]
  const p = inv.parliament
  const s = p?.synthesis
  return (
    <details className="mt-2 text-xs text-zinc-300">
      <summary className="cursor-pointer">
        <Tag tone={st?.tone}>{st?.label ?? inv.status}</Tag> <span className="ml-1 text-zinc-500">{inv.verification.reasons[0]}</span>
      </summary>
      <div className="mt-2 space-y-2 border-l border-white/10 pl-3">
        {inv.reviewNote && <p className="text-amber-200/80">{inv.reviewNote}</p>}
        {inv.verification.remediation && <p>Proposed fix (needs your approval): {inv.verification.remediation.title}</p>}
        {s?.reasoning_summary && <p>{s.reasoning_summary}</p>}
        <Points title="Agreed by the parliament (opinion, not proof)" items={s?.consensus} />
        <Points title="Disagreements" items={s?.disagreements} />
        <Points title="Unsupported claims" items={s?.unsupported_claims} />
        <Points title="Missing evidence" items={s?.missing_evidence} />
        <Points title="Challenges" items={p?.moves.filter((m) => m.type === 'challenge').slice(0, 6).map((m) => `${seatName(m.from)}${m.to ? ` → ${seatName(m.to)}` : ''}: ${m.text}`)} />
        <Points title="Members that failed" items={p?.failed.map((f) => `${seatName(f.seat)} (${f.stage})`)} />
        {inv.sources.some((x) => x.injection) && <p className="text-red-300">A source contained text aimed at the AI and was not counted.</p>}
        <p className="text-zinc-500">
          Full text read for {inv.sources.filter((x) => x.fullTextRead).length} of {inv.sources.length} sources · {inv.verification.components.independentOrigins} independent origin(s) · {inv.usage.calls} model calls
        </p>
      </div>
    </details>
  )
}
