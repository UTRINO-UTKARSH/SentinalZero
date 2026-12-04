// Early warnings from the AI news filter: threats reported in community news that hit the user's
// packages, each verified against npm/PyPI and checked against OSV.
import { safeHref, timeAgo } from '../lib/format'
import { shownStatus } from '../lib/investigation'
import Investigation from './Investigation'
import { Button, Spinner, Tag } from './ui'

const TYPE = {
  compromised_release: 'compromised release',
  malicious_package: 'malicious package',
  vulnerability: 'vulnerability',
  exploit: 'exploit',
  typosquat: 'typosquat',
  other: 'security issue',
}

const STATUS = {
  'early-warning': {
    label: '⚠ Early warning',
    note: 'Reported in the community; no matching advisory in official databases yet',
    cls: 'border-red-500/40 bg-red-500/[0.07]',
    tag: 'red',
  },
  'single-source': {
    label: 'Unconfirmed report',
    note: 'Only one site reports it and the registry shows nothing unusual yet — watch it, don’t panic',
    cls: 'border-amber-400/30 bg-amber-400/[0.04]',
    tag: 'amber',
  },
  confirmed: { label: 'Confirmed', note: 'Now listed in official databases (OSV)', cls: 'border-orange-500/30 bg-orange-500/[0.05]', tag: 'amber' },
  'source-unavailable': {
    label: 'Could not verify',
    note: 'An official database was unreachable, so this is not an all-clear',
    cls: 'border-amber-400/30 bg-amber-400/[0.04]',
    tag: 'amber',
  },
  contradicted: { label: 'Contradicted', note: 'The code checks contradict this report', cls: 'border-white/10 bg-white/[0.02]', tag: 'default' },
  'unknown-version': {
    label: 'Check your version',
    note: 'You use this package but your version is unknown — run a package test',
    cls: 'border-amber-400/30 bg-amber-400/[0.04]',
    tag: 'amber',
  },
  'other-version': { label: 'Other versions', note: 'Reported for versions you don’t use', cls: 'border-white/10 bg-white/[0.02]', tag: 'default' },
}

export default function EarlyWarnings({ alerts, ai, onScan, scanning, showOther = false, title = 'Early warnings from community news' }) {
  const suspects = (alerts?.suspects ?? []).filter((s) => s.inStack && (showOther || s.status !== 'other-version'))
  const aiOff = ai && !ai.configured

  return (
    <section className="sz-panel">
      <header className="flex flex-wrap items-center gap-3 border-b border-white/[0.07] px-5 py-3.5">
        <h2 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-zinc-400">
          <span className="mr-1.5 text-red-400">✦</span>
          {title}
        </h2>
        {alerts?.scannedAt && (
          <span className="text-xs text-zinc-500">
            scanned {timeAgo(alerts.scannedAt)}
            {alerts.model ? ` · AI ${alerts.model}` : ''}
          </span>
        )}
        {onScan && (
          <Button
            variant="ghost"
            className="ml-auto !py-1.5 text-xs"
            onClick={onScan}
            disabled={scanning || aiOff}
            title="Reads the latest community news with AI and checks every reported package against your stack and OSV (uses ~20 Scrapingdog credits)"
          >
            {scanning ? <Spinner className="h-3 w-3" /> : '✦'} {scanning ? 'Scanning news…' : alerts ? 'Scan again' : 'Scan news for my packages'}
          </Button>
        )}
      </header>

      <div className="p-5">
        {aiOff ? (
          <p className="text-sm text-zinc-500">
            AI is off. Add <code className="text-zinc-300">GROQ_API_KEY</code> to <code className="text-zinc-300">backend/.env</code> and restart the backend to get early
            warnings from community news.
          </p>
        ) : !alerts ? (
          <p className="text-sm text-zinc-500">
            Not scanned yet. The AI reads community news (GitHub, X, Reddit, blogs), extracts which package versions are reported as compromised or vulnerable, verifies
            them, and warns you if one is in your stack <span className="text-zinc-300">before official databases list it</span>.
          </p>
        ) : suspects.length === 0 && (alerts.errors?.length || alerts.skipped) ? (
          <p className="text-sm text-amber-300/90">Some news items could not be analysed, so this scan is incomplete.</p>
        ) : suspects.length === 0 ? (
          <p className="text-sm text-emerald-300/90">
            ✓ No reported threats affect your packages in the {alerts.scanned ?? ''} latest news items.
          </p>
        ) : (
          <ul className="space-y-3">
            {suspects.map((s) => {
              const st = STATUS[shownStatus(s)] ?? STATUS['other-version']
              return (
                <li key={`${s.ecosystem}:${s.name}`} className={`rounded-2xl border p-4 ${st.cls}`}>
                  <div className="flex flex-wrap items-center gap-2">
                    <Tag tone={st.tag}>{st.label}</Tag>
                    <span className="font-mono text-sm font-semibold text-white">
                      {s.name}
                      {s.yourVersion && <span className="text-red-300">@{s.yourVersion}</span>}
                    </span>
                    {s.types.map((t) => (
                      <span key={t} className="text-xs text-zinc-400">
                        {TYPE[t] ?? t}
                      </span>
                    ))}
                    <span className="ml-auto text-xs text-zinc-500" title="How sure the model is that it read the report correctly, not the chance the threat is real">AI reading confidence {Math.round(s.confidence * 100)}%</span>
                  </div>
                  <p className="mt-1.5 text-sm text-zinc-200">{s.summary}</p>
                  {s.investigation && <Investigation id={s.investigation.id} />}
                  <p className="mt-1 text-xs text-zinc-500">
                    {st.note}
                    {s.versions.length > 0 && <> · reported versions: {s.versions.join(', ')}</>}
                    {s.osvIds?.length > 0 && <> · {s.osvIds.join(', ')}</>}
                    {s.otherAdvisories > 0 && <> · {s.otherAdvisories} other advisories for your version (run a package test)</>}
                    {s.latest && <> · latest release {s.latest}</>}
                  </p>
                  {s.corroboration?.length > 0 && <p className="mt-1 text-xs text-red-200/80">Backed by: {s.corroboration.join(' · ')}</p>}
                  {s.sources.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
                      {s.sources.map((src) => (
                        <a key={src.url} href={safeHref(src.url)} target="_blank" rel="noreferrer noopener" className="max-w-xs truncate text-zinc-400 hover:text-white">
                          {src.source}: {src.title}
                        </a>
                      ))}
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        )}
        {alerts?.errors?.length > 0 && <p className="mt-3 text-xs text-amber-300/80">Some news items couldn’t be analysed: {alerts.errors[0]}</p>}
      </div>
    </section>
  )
}
