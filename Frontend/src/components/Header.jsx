import { useRef } from 'react'

export default function Header({ appName, depCount, manifestName, onUpload, onReset, error }) {
  const input = useRef(null)

  return (
    <header className="border-b border-slate-800 bg-slate-950/80 backdrop-blur">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-4 px-6 py-4">
        <div className="flex items-center gap-2">
          <span className="grid h-8 w-8 place-items-center rounded-lg bg-emerald-500/15 text-emerald-400 ring-1 ring-emerald-500/40">
            ◉
          </span>
          <div>
            <h1 className="text-lg font-semibold leading-tight text-white">SentinalZero</h1>
            <p className="text-xs text-slate-500">Early warning for fintech &amp; crypto dependencies</p>
          </div>
        </div>

        <div className="ml-auto flex items-center gap-3 text-sm">
          <div className="text-right">
            <div className="font-medium text-slate-200">{appName}</div>
            <div className="text-xs text-slate-500">
              {manifestName} · {depCount} dependencies
            </div>
          </div>
          <input
            ref={input}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) onUpload(f)
              e.target.value = ''
            }}
          />
          <button
            onClick={() => input.current.click()}
            className="rounded-lg bg-emerald-500 px-3 py-2 font-medium text-slate-950 hover:bg-emerald-400"
          >
            Upload package.json
          </button>
          {onReset && (
            <button onClick={onReset} className="rounded-lg px-3 py-2 text-slate-400 hover:text-white">
              Back to demo
            </button>
          )}
        </div>
      </div>
      {error && <div className="bg-red-500/10 px-6 py-2 text-center text-sm text-red-400">{error}</div>}
    </header>
  )
}
