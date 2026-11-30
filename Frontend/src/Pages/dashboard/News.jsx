import { useEffect, useMemo, useRef, useState } from 'react'
import { Button, Card, CredibilityBar, Empty, Icon, PageHeader, SeverityBadge, Spinner, Tag } from '../../components/ui'
import { analyzeSource, CREDIBILITY, getNews } from '../../lib/news'
import { timeAgo } from '../../lib/format'
import { useWorkspace } from '../../lib/workspace'

const SOURCES = ['All', 'GitHub', 'X', 'Reddit', 'News', 'Blog', 'Hacker News', 'GitHub Advisory']
const compact = (n) => (n == null ? '—' : Intl.NumberFormat('en', { notation: 'compact' }).format(Number(n)))

const SOURCE_STYLE = {
  'Hacker News': { badge: 'Y', cls: 'bg-orange-500/15 text-orange-300' },
  'GitHub Advisory': { badge: 'GA', cls: 'bg-sky-500/15 text-sky-300' },
  GitHub: { badge: 'GH', cls: 'bg-zinc-500/20 text-zinc-200' },
  X: { badge: '𝕏', cls: 'bg-zinc-500/20 text-zinc-100' },
  Reddit: { badge: 'R', cls: 'bg-orange-600/15 text-orange-400' },
  Blog: { badge: 'B', cls: 'bg-violet-500/15 text-violet-300' },
  News: { badge: 'N', cls: 'bg-red-500/15 text-red-300' },
}

const TAG_TONE = { 'Supply chain': 'red', Exploit: 'red', Vulnerability: 'amber', Release: 'green' }

export default function News() {
  const { packages } = useWorkspace()
  const [input, setInput] = useState('')
  const [query, setQuery] = useState('')
  const [reload, setReload] = useState(0)
  const [result, setResult] = useState({ key: null, items: [], errors: [], scrapingdog: null })
  const [source, setSource] = useState('All')
  const [mineOnly, setMineOnly] = useState(false)

  const lastReload = useRef(0)
  const key = `${query}|${reload}`
  const loading = result.key !== key

  useEffect(() => {
    let alive = true
    // only the fetch triggered by the Refresh button bypasses the backend cache (it costs credits)
    const fresh = reload !== lastReload.current
    lastReload.current = reload
    getNews({ query, packages, fresh }).then((r) => alive && setResult({ key, ...r }))
    return () => {
      alive = false
    }
  }, [key, query, packages, reload])

  const counts = useMemo(() => {
    const c = { All: result.items.length }
    result.items.forEach((i) => (c[i.source] = (c[i.source] ?? 0) + 1))
    return c
  }, [result.items])

  const visible = result.items.filter((i) => (source === 'All' || i.source === source) && (!mineOnly || i.matched.length))

  const mentions = useMemo(() => {
    const m = {}
    result.items.forEach((i) => i.matched.forEach((p) => (m[p] = (m[p] ?? 0) + 1)))
    return Object.entries(m).sort((a, b) => b[1] - a[1])
  }, [result.items])

  const search = (q) => {
    setInput(q)
    setQuery(q.trim())
  }

  return (
    <>
      <PageHeader
        title="News & signals"
        subtitle="What the tech community is saying about packages, breaches and vulnerabilities — matched against the packages you use."
        actions={
          <Button variant="ghost" onClick={() => setReload((n) => n + 1)} disabled={loading}>
            <Icon name="refresh" /> Refresh
          </Button>
        }
      />

      {/* search */}
      <form
        onSubmit={(e) => {
          e.preventDefault()
          search(input)
        }}
        className="flex items-center gap-2 rounded-2xl border border-white/10 bg-zinc-900/70 p-2 pl-4 focus-within:border-red-500/50"
      >
        <Icon name="search" className="h-5 w-5 text-zinc-500" />
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask about a package, CVE or topic — e.g. chalk, lodash, CVE-2021-23337, npm malware"
          className="min-w-0 flex-1 bg-transparent py-2 text-sm text-white outline-none placeholder:text-zinc-500"
        />
        {query && (
          <Button type="button" variant="subtle" onClick={() => search('')}>
            Clear
          </Button>
        )}
        <Button type="submit">Search</Button>
      </form>

      <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
        <span className="text-zinc-500">Your packages:</span>
        {packages.slice(0, 10).map((p) => (
          <button
            key={p.name}
            onClick={() => search(p.name)}
            className={`rounded-full border px-2.5 py-1 font-mono transition ${
              query === p.name ? 'border-red-500/50 bg-red-500/10 text-red-300' : 'border-white/10 text-zinc-300 hover:border-white/25'
            }`}
          >
            {p.name}
          </button>
        ))}
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,1fr)_300px]">
        <div>
          {/* filters */}
          <div className="mb-4 flex flex-wrap items-center gap-2">
            {SOURCES.map((s) => (
              <button
                key={s}
                onClick={() => setSource(s)}
                className={`rounded-full px-3 py-1.5 text-xs font-medium transition ${
                  source === s ? 'bg-white text-black' : 'bg-white/[0.04] text-zinc-400 hover:bg-white/[0.08] hover:text-white'
                }`}
              >
                {s} <span className="opacity-60">{counts[s] ?? 0}</span>
              </button>
            ))}
            <label className="ml-auto flex cursor-pointer items-center gap-2 text-xs text-zinc-400">
              <input type="checkbox" checked={mineOnly} onChange={(e) => setMineOnly(e.target.checked)} className="accent-red-600" />
              Only my packages
            </label>
          </div>

          {result.errors.length > 0 && !loading && (
            <div className="mb-4 rounded-xl border border-amber-400/20 bg-amber-400/5 px-4 py-2 text-xs text-amber-200">
              Some sources didn&apos;t respond: {result.errors.join(' · ')}
            </div>
          )}

          {loading ? (
            <div className="flex items-center gap-3 py-16 text-sm text-zinc-400">
              <Spinner /> Fetching from Hacker News, GitHub Advisories and community sources…
            </div>
          ) : visible.length === 0 ? (
            <Empty icon="⌕" title="Nothing found">
              Try a different package name or topic, or switch the source filter to All.
            </Empty>
          ) : (
            <ul className="space-y-3">
              {visible.map((item) => (
                <NewsItem key={item.id} item={item} />
              ))}
            </ul>
          )}
        </div>

        {/* right rail */}
        <div className="space-y-6">
          <Card title="Mentions in your stack">
            {mentions.length ? (
              <ul className="space-y-2">
                {mentions.map(([name, n]) => (
                  <li key={name}>
                    <button onClick={() => search(name)} className="flex w-full items-center justify-between text-sm hover:text-white">
                      <span className="font-mono text-zinc-200">{name}</span>
                      <span className="rounded-full bg-red-500/15 px-2 text-xs font-semibold text-red-300">{n}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-zinc-500">None of your packages are mentioned in this feed.</p>
            )}
          </Card>

          <Card title="Source credibility">
            <ul className="space-y-2.5">
              {Object.entries(CREDIBILITY).map(([s, v]) => (
                <li key={s} className="flex items-center justify-between text-xs">
                  <span className="text-zinc-300">{s}</span>
                  <CredibilityBar value={v} />
                </li>
              ))}
            </ul>
          </Card>

          <ScrapingdogStatus meta={result.scrapingdog} loading={loading} />
        </div>
      </div>
    </>
  )
}

function ScrapingdogStatus({ meta, loading }) {
  const connected = meta && !meta.fallback && meta.configured !== false
  const used = meta?.creditsUsedToday
  const limit = meta?.dailyCreditLimit
  return (
    <Card
      title="Scrapingdog"
      right={
        !loading && (
          <span className={`flex items-center gap-1.5 text-xs ${connected ? 'text-emerald-400' : 'text-amber-300'}`}>
            <span className={`h-1.5 w-1.5 rounded-full ${connected ? 'bg-emerald-400' : 'bg-amber-300'}`} />
            {connected ? 'Connected' : 'Not connected'}
          </span>
        )
      }
    >
      {loading ? (
        <p className="text-xs text-zinc-500">Checking…</p>
      ) : connected ? (
        <div className="space-y-3 text-xs text-zinc-400">
          <div>
            <div className="flex justify-between">
              <span>Credits used today</span>
              <span className="tabular-nums text-zinc-200">
                {used} / {limit}
              </span>
            </div>
            <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-white/10">
              <div className="h-full rounded-full bg-red-500" style={{ width: `${Math.min(100, (used / limit) * 100)}%` }} />
            </div>
          </div>
          {meta.keys != null && (
            <div className="flex justify-between">
              <span>API keys</span>
              <span className="text-zinc-200">
                {meta.activeKeys} of {meta.keys} active
              </span>
            </div>
          )}
          {meta.remainingCredits != null && (
            <div className="flex justify-between">
              <span>Credits left (all keys)</span>
              <span className="tabular-nums text-zinc-200">{meta.remainingCredits.toLocaleString()}</span>
            </div>
          )}
          <div>GitHub, X, Reddit, news and blog results are live{meta.cached ? ' (cached)' : ''}.</div>
          {meta.query && <div className="break-words font-mono text-[10px] text-zinc-600">{meta.query}</div>}
        </div>
      ) : (
        <p className="text-xs leading-relaxed text-zinc-500">
          The backend isn&apos;t reachable or has no API key, so GitHub, X, Reddit and blog items are <span className="text-zinc-300">samples</span>. Start{' '}
          <code className="text-zinc-300">backend</code> with <code className="text-zinc-300">SCRAPINGDOG_API_KEY</code> set to go live.
        </p>
      )}
    </Card>
  )
}

function Analysis({ url }) {
  const [state, setState] = useState({ status: 'idle' })
  if (state.status === 'idle')
    return (
      <button
        onClick={() => {
          setState({ status: 'loading' })
          analyzeSource(url).then(
            (data) => setState({ status: 'done', data }),
            (e) => setState({ status: 'error', error: e.message }),
          )
        }}
        className="text-xs font-medium text-red-400 hover:text-red-300"
        title="Fetch this page through Scrapingdog and extract package versions, IDs and red flags"
      >
        Analyze source
      </button>
    )
  if (state.status === 'loading')
    return (
      <span className="flex items-center gap-2 text-xs text-zinc-400">
        <Spinner className="h-3 w-3" /> Analyzing…
      </span>
    )
  if (state.status === 'error') return <span className="text-xs text-amber-300">Analysis failed: {state.error}</span>

  const d = state.data
  const nothing = !d.packages.length && !d.ids.length && !d.keywords.length
  return (
    <div className="mt-3 w-full space-y-2 rounded-xl border border-white/[0.07] bg-black/40 p-3 text-xs">
      <div className="flex items-center justify-between text-zinc-500">
        <span className="font-semibold uppercase tracking-wider">Analyst · extracted claims</span>
        <span>{d.via}</span>
      </div>
      {nothing && <div className="text-zinc-400">No package versions, advisory IDs or red-flag terms found on this page.</div>}
      {d.packages.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-zinc-500">Versions named:</span>
          {d.packages.map((p) => (
            <span key={p} className="rounded bg-red-500/15 px-1.5 py-0.5 font-mono text-red-300">
              {p}
            </span>
          ))}
        </div>
      )}
      {d.ids.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-zinc-500">Advisory IDs:</span>
          {d.ids.map((id) => (
            <Tag key={id}>{id}</Tag>
          ))}
        </div>
      )}
      {d.keywords.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-zinc-500">Red flags:</span>
          {d.keywords.map((k) => (
            <Tag key={k.keyword} tone="amber">
              {k.keyword} ×{k.count}
            </Tag>
          ))}
        </div>
      )}
      {d.excerpts.map((x) => (
        <p key={x} className="border-l-2 border-red-500/40 pl-2 text-zinc-300">
          “{x}”
        </p>
      ))}
    </div>
  )
}

function NewsItem({ item }) {
  const style = SOURCE_STYLE[item.source] ?? SOURCE_STYLE.Blog
  return (
    <li
      className={`group rounded-2xl border p-4 transition hover:border-white/15 ${
        item.contested ? 'border-red-500/30 bg-red-500/[0.04]' : item.matched.length ? 'border-red-500/20 bg-zinc-900/60' : 'border-white/[0.07] bg-zinc-900/40'
      }`}
    >
      <div className="flex gap-3">
        <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl text-xs font-bold ${style.cls}`}>{style.badge}</span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-zinc-500">
            <span className="font-medium text-zinc-300">{item.source}</span>
            {(item.author || item.publisher) && (
              <span className="text-zinc-400">
                {item.author ?? item.publisher}
                {item.verifiedAuthor && <span className="ml-0.5 text-sky-400">✓</span>}
              </span>
            )}
            <span>·</span>
            <span>{timeAgo(item.time)}</span>
            {item.points != null && (
              <>
                <span>·</span>
                <span>
                  {item.points} pts · {item.comments ?? 0} comments
                </span>
              </>
            )}
            {item.engagement && (
              <>
                <span>·</span>
                <span>
                  {compact(item.engagement.views)} views · {compact(item.engagement.likes)} likes
                </span>
              </>
            )}
            {!item.live && <Tag>Sample</Tag>}
            {item.contested && <Tag tone="red">Contested claim</Tag>}
            <span className="ml-auto">
              <CredibilityBar value={item.credibility} />
            </span>
          </div>

          <a href={item.url} target="_blank" rel="noreferrer noopener" className="mt-1 block font-semibold leading-snug text-white hover:text-red-300">
            {item.title}
            <Icon name="external" className="ml-1.5 inline h-3.5 w-3.5 opacity-0 transition group-hover:opacity-60" />
          </a>
          {item.snippet && <p className="mt-1 line-clamp-2 text-sm text-zinc-400">{item.snippet}</p>}

          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            {item.severity && <SeverityBadge level={item.severity} />}
            {item.tags.map((t) => (
              <Tag key={t} tone={TAG_TONE[t]}>
                {t}
              </Tag>
            ))}
            {item.matched.map((p) => (
              <span key={p} className="rounded-md bg-red-600 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-white">
                in your stack: {p}
              </span>
            ))}
            <span className="ml-auto flex items-center gap-4">
              {item.discussion && item.discussion !== item.url && (
                <a href={item.discussion} target="_blank" rel="noreferrer noopener" className="text-xs text-zinc-500 hover:text-white">
                  Discussion →
                </a>
              )}
            </span>
          </div>
          {item.url && !item.official && item.live && (
            <div className="mt-2 flex justify-end">
              <Analysis url={item.url} />
            </div>
          )}
          {item.via && <div className="mt-1.5 text-[10px] text-zinc-600">via {item.via}</div>}
        </div>
      </div>
    </li>
  )
}
