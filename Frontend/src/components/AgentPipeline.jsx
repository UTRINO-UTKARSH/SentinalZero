import { useEffect, useState } from 'react'
import { AGENTS } from '../data/demo'

const ROLE = {
  Scout: 'Watches the web via Scrapingdog',
  Analyst: 'Extracts claims, matches manifest',
  Risk: 'Scores money at risk',
  Verifier: 'Checks evidence & credibility',
  Responder: 'Proposes the fix',
}

// Shows each agent's output. "Replay" steps through them one by one for the demo.
export default function AgentPipeline({ outputs }) {
  const [step, setStep] = useState(AGENTS.length)
  const running = step < AGENTS.length

  useEffect(() => {
    if (!running) return
    const id = setTimeout(() => setStep((s) => s + 1), 900)
    return () => clearTimeout(id)
  }, [step, running])

  return (
    <div>
      <div className="mb-3 flex items-center justify-between">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">Agent investigation</h3>
        <button
          onClick={() => setStep(0)}
          disabled={running}
          className="rounded-md border border-slate-700 px-2 py-1 text-xs text-slate-300 hover:border-emerald-500 hover:text-emerald-400 disabled:opacity-40"
        >
          {running ? 'Investigating…' : '▶ Replay'}
        </button>
      </div>
      <ol className="space-y-2">
        {AGENTS.map((name, i) => {
          const state = i < step ? 'done' : i === step ? 'active' : 'pending'
          return (
            <li
              key={name}
              className={`flex gap-3 rounded-lg border p-3 transition ${
                state === 'done'
                  ? 'border-slate-800 bg-slate-900'
                  : state === 'active'
                    ? 'border-emerald-500/50 bg-emerald-500/5'
                    : 'border-slate-800/50 opacity-40'
              }`}
            >
              <span
                className={`mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full text-xs font-bold ${
                  state === 'done'
                    ? 'bg-emerald-500 text-slate-950'
                    : state === 'active'
                      ? 'animate-pulse bg-emerald-500/30 text-emerald-300'
                      : 'bg-slate-800 text-slate-500'
                }`}
              >
                {state === 'done' ? '✓' : i + 1}
              </span>
              <div className="min-w-0">
                <div className="text-sm font-medium text-slate-100">
                  {name} <span className="font-normal text-slate-500">· {ROLE[name]}</span>
                </div>
                <div className="mt-0.5 text-sm text-slate-400">
                  {state === 'done' ? outputs[name] : state === 'active' ? 'Working…' : 'Waiting'}
                </div>
              </div>
            </li>
          )
        })}
      </ol>
    </div>
  )
}
