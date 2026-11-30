import { useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import EarlyWarnings from '../../components/EarlyWarnings'
import { Button, Card, CredibilityBar, Empty, Icon, PageHeader, SeverityBadge, Spinner, Tag } from '../../components/ui'
import { aiFilter, aiSearch, isQuestion, useAiStatus } from '../../lib/ai'
import { AI_TYPE, analyzeSource, communitySignals, CREDIBILITY, fastSources, rankNews, relatedSearches } from '../../lib/news'
import { safeHref, timeAgo } from '../../lib/format'
import { useWorkspace } from '../../lib/workspace'

const SOURCES = ['All', 'GitHub', 'X', 'Reddit', 'News', 'Blog', 'Hacker News', 'GitHub Advisory']
const MAX_PAGES = 10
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

const TAG_TONE = { 'Supply chain': 'red', Attack: 'red', Exploit: 'red', Vulnerability: 'amber', Release: 'green' }

export default function News() {
  const { packages: allPackages, alerts, setAlerts, appName } = useWorkspace()
  // news is matched against your direct npm / PyPI dependencies (a lockfile can list thousands of indirect ones)
  const packages = useMemo(() => allPackages.filter((p) => p.direct !== false && (p.ecosystem === 'npm' || p.ecosystem === 'pypi')).slice(0, 300), [allPackages])
  const ai = useAiStatus()
  // the search lives in the URL (?q=…&page=2): shareable, Back works, the sidebar search can link here
  const [params, setParams] = useSearchParams()
  const query = (params.get('q') ?? '').trim()
  const page = Math.min(Math.max(Number.parseInt(params.get('page') ?? '1', 10) || 1, 1), MAX_PAGES) - 1 // 0-based
  const exact = params.get('exact') === '1' // user opted out of smart search for this query

  const [input, setInput] = useState(query)
  const [syncedQuery, setSyncedQuery] = useState(query)
  if (syncedQuery !== query) {
    // the query changed from outside (sidebar search, related search, Back button)
    setSyncedQuery(query)
    setInput(query)
  }

  const [reload, setReload] = useState(0)
  const [source, setSource] = useState('All')
  const [mineOnly, setMineOnly] = useState(false)
  const [sort, setSort] = useState('relevance')
  const [showLow, setShowLow] = useState(false)
  // results arrive in parts: plan (smart search, ~1 s), fast (HN + GitHub, ~1 s), community (Scrapingdog, ~5-15 s)
  const [data, setData] = useState({ key: null, plan: undefined, fast: null, community: null })
  const [aiData, setAiData] = useState({ key: null, verdicts: null, error: null })

  const lastReload = useRef(0)
  const key = `${query}|${page}|${reload}|${exact}`
  const current = data.key === key ? data : { plan: undefined, fast: null, community: null }
  const loadingFast = !current.fast
  const loadingCommunity = !current.community
  const plan = current.plan ?? null

  useEffect(() => {
    let alive = true
    // only the fetch triggered by the Refresh button bypasses the backend cache (it costs credits)
    const fresh = reload !== lastReload.current
    lastReload.current = reload
    const put = (part) => (value) =>
      alive && setData((d) => (d.key === key ? { ...d, [part]: value } : { key, plan: undefined, fast: null, community: null, [part]: value }))

    const run = async () => {
      // ③ smart search: turn a question into the right query for each source (skipped when AI is off)
      let p = null
      if (query && !exact && isQuestion(query)) {
        try {
          p = (await aiSearch(query, packages)).plan
        } catch {
          p = null // AI off or failed: search the words as typed
        }
      }
      put('plan')(p)
      fastSources({ query: p?.hn_query ?? query, page, advisoryPackage: p?.packages.length === 1 ? p.packages[0] : undefined }).then(put('fast'))
      communitySignals(query, packages, { fresh, page, sq: p?.web_query, nq: p?.news_query }).then(put('community'))
    }
    run()
    return () => {
      alive = false
    }
  }, [key, query, page, exact, packages, reload])

  // what to rank relevance against: the AI's reading of the question, or the words typed
  const rankQuery = plan ? [...plan.packages, plan.topic].filter(Boolean).join(' ') || query : query
  const raw = useMemo(() => [...(current.fast?.items ?? []), ...(current.community?.items ?? [])], [current.fast, current.community])
  const preRanked = useMemo(() => rankNews(raw, { query: rankQuery, packages, sort }), [raw, rankQuery, packages, sort])

  // ① AI filter: once everything has loaded, classify the items and update early warnings
  const verdicts = aiData.key === key ? aiData.verdicts : null
  const aiBusy = Boolean(ai?.configured) && !loadingFast && !loadingCommunity && aiData.key !== key
  useEffect(() => {
    if (!ai?.configured || loadingFast || loadingCommunity) return
    let alive = true
    const items = [...preRanked.confident, ...preRanked.low].filter((i) => !i.official && i.live && i.confidence >= 0.3).slice(0, 15)
    aiFilter(items, packages, appName).then(
      (r) => {
        if (!alive) return
        // rate limit reached part-way: show what was checked; the rest is checked on the next refresh
        const note = r.skipped ? `checked ${items.length - r.skipped} of ${items.length} stories — the rest on the next refresh (Groq rate limit)` : (r.errors?.[0] ?? null)
        setAiData({ key, verdicts: new Map(r.results.map((v) => [v.id, v])), error: note })
        // only the default feed (no search) refreshes the stack-wide alerts
        if (!query && page === 0) setAlerts({ suspects: r.suspects, model: r.model, errors: r.errors, scannedAt: new Date().toISOString(), scanned: items.length })
      },
      (e) => alive && setAiData({ key, verdicts: null, error: e.message }),
    )
    return () => {
      alive = false
    }
  }, [ai?.configured, loadingFast, loadingCommunity, preRanked, packages, appName, key, query, page, setAlerts])

  const ranked = useMemo(() => (verdicts ? rankNews(raw, { query: rankQuery, packages, sort, ai: verdicts }) : preRanked), [verdicts, raw, rankQuery, packages, sort, preRanked])
  const all = useMemo(() => [...ranked.confident, ...ranked.low], [ranked])

  const counts = useMemo(() => {
    const c = { All: all.length }
    all.forEach((i) => (c[i.source] = (c[i.source] ?? 0) + 1))
    return c
  }, [all])

  const keep = (i) => (source === 'All' || i.source === source) && (!mineOnly || i.matched.length)
  const confident = ranked.confident.filter(keep)
  const low = ranked.low.filter(keep)

  const mentions = useMemo(() => {
    const m = {}
    all.forEach((i) => i.matched.forEach((p) => (m[p] = (m[p] ?? 0) + 1)))
    return Object.entries(m).sort((a, b) => b[1] - a[1])
  }, [all])

  const errors = [...(current.fast?.errors ?? []), ...(current.community?.error ? [`Scrapingdog: ${current.community.error}`] : [])]
  const hasMore = Boolean(current.fast?.hasMore || current.community?.hasMore) && page + 1 < MAX_PAGES
  const related = relatedSearches(query, packages, current.community?.related ?? [])
  const scrapingdogMeta = current.community ? { ...current.community.meta, fallback: Boolean(current.community.fallback) } : null

  const go = (q, p = 1, { exact: ex = false } = {}) => {
    const next = {}
    if (q) next.q = q
    if (p > 1) next.page = String(p)
    if (ex || (exact && q === query)) next.exact = '1'
    setParams(next)
    setShowLow(false)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }
  const search = (q) => go(q.trim(), 1)

  return (
    <>
      <PageHeader
        title="News & signals"
        subtitle="What the tech community is saying about packages, breaches and vulnerabilities — matched against the packages you use and ranked by how trustworthy and relevant each item is."
        actions={
          <Button variant="ghost" onClick={() => setReload((n) => n + 1)} disabled={loadingFast || loadingCommunity}>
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
          placeholder="Search a package, CVE or topic — e.g. lodash, CVE-2021-23337, npm worm, is axios safe?"
          className="min-w-0 flex-1 bg-transparent py-2 text-sm text-white outline-none placeholder:text-zinc-500"
          aria-label="Search news and signals"
        />
        {(query || input) && (
          <Button type="button" variant="subtle" onClick={() => search('')}>
            Clear
          </Button>
        )}
        <Button type="submit" disabled={!input.trim() && !query}>
          Search
        </Button>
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

      {/* ③ smart search: show how the question was understood, with a way out */}
      {plan && (
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-red-500/20 bg-red-500/[0.05] px-4 py-2 text-xs text-zinc-300">
          <span className="text-red-400">✦</span>
          AI searched for <span className="font-semibold text-white">{plan.web_query}</span>
          {plan.packages.length > 0 && (
            <span className="text-zinc-500">
              (about <span className="font-mono text-zinc-300">{plan.packages.join(', ')}</span>)
            </span>
          )}
          <button onClick={() => go(query, 1, { exact: true })} className="ml-auto text-zinc-400 underline-offset-2 hover:text-white hover:underline">
            Search exactly “{query}” instead
          </button>
        </div>
      )}

      {/* ① early warnings for the user's stack, from the AI news filter */}
      {(alerts?.suspects ?? []).some((s) => s.inStack && s.status !== 'other-version') && (
        <div className="mt-6">
          <EarlyWarnings alerts={alerts} ai={ai} />
        </div>
      )}

      <div className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,1fr)_300px]">
        <div>
          {/* results header */}
          <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
            <span className="text-zinc-300">
              {loadingFast ? (
                'Searching…'
              ) : (
                <>
                  {query ? (
                    <>
                      {all.length} results for <span className="font-semibold text-white">“{query}”</span>
                    </>
                  ) : (
                    <>{all.length} latest signals for your stack</>
                  )}
                  {page > 0 && <span className="text-zinc-500"> · page {page + 1}</span>}
                </>
              )}
            </span>
            {loadingCommunity && !loadingFast && (
              <span className="flex items-center gap-2 text-xs text-zinc-500">
                <Spinner className="h-3 w-3" /> Searching GitHub, X, Reddit and news…
              </span>
            )}
            {aiBusy && (
              <span className="flex items-center gap-2 text-xs text-zinc-500">
                <Spinner className="h-3 w-3" /> AI is checking the results…
              </span>
            )}
            {verdicts && <span className="text-xs text-red-300/80">✦ AI-checked</span>}
            {aiData.key === key && aiData.error && <span className="text-xs text-amber-300/80">AI: {aiData.error}</span>}
            <div className="ml-auto flex rounded-full border border-white/10 p-0.5 text-xs">
              {[
                ['relevance', 'Most relevant'],
                ['newest', 'Newest'],
              ].map(([v, label]) => (
                <button
                  key={v}
                  onClick={() => setSort(v)}
                  className={`rounded-full px-3 py-1 transition ${sort === v ? 'bg-white text-black' : 'text-zinc-400 hover:text-white'}`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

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

          {errors.length > 0 && !loadingCommunity && (
            <div className="mb-4 rounded-xl border border-amber-400/20 bg-amber-400/5 px-4 py-2 text-xs text-amber-200">
              Some sources didn&apos;t respond: {errors.join(' · ')}
            </div>
          )}

          {loadingFast && loadingCommunity ? (
            <div className="flex items-center gap-3 py-16 text-sm text-zinc-400">
              <Spinner /> Searching Hacker News, GitHub Advisories and community sources…
            </div>
          ) : confident.length === 0 && low.length === 0 ? (
            loadingCommunity ? (
              <div className="flex items-center gap-3 py-16 text-sm text-zinc-400">
                <Spinner /> Still searching GitHub, X, Reddit and news…
              </div>
            ) : (
              <Empty icon="⌕" title={query ? `No results for “${query}”` : 'Nothing found'}>
                Try one of the related searches below, a package name, or switch the source filter to All.
              </Empty>
            )
          ) : (
            <>
              {confident.length > 0 ? (
                <ul className="space-y-3">
                  {confident.map((item) => (
                    <NewsItem key={item.id} item={item} />
                  ))}
                </ul>
              ) : (
                <div className="rounded-2xl border border-dashed border-white/10 px-5 py-6 text-sm text-zinc-400">
                  No high-confidence results{query ? ` for “${query}”` : ''}. The lower-confidence ones are below.
                </div>
              )}

              {/* lower-confidence results: kept, but always at the end */}
              {low.length > 0 && (
                <div className="mt-6">
                  <button
                    onClick={() => setShowLow((v) => !v)}
                    className="flex w-full items-center gap-3 rounded-xl border border-white/[0.07] bg-white/[0.02] px-4 py-3 text-left text-sm text-zinc-400 hover:text-white"
                  >
                    <span className={`transition ${showLow ? 'rotate-90' : ''}`}>▸</span>
                    <span className="flex-1">
                      {low.length} lower-confidence result{low.length > 1 ? 's' : ''}{' '}
                      <span className="text-zinc-600">— under 50%: weak source, off-topic, old, unverified or not news</span>
                    </span>
                  </button>
                  {showLow && (
                    <ul className="mt-3 space-y-3 opacity-80">
                      {low.map((item) => (
                        <NewsItem key={item.id} item={item} />
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </>
          )}

          {/* end of list: related searches + pagination, like a search engine */}
          {!loadingFast && (
            <div className="mt-10 border-t border-white/[0.07] pt-8">
              {related.length > 0 && (
                <>
                  <div className="mb-3 flex items-center gap-2 font-semibold text-zinc-200">
                    <Icon name="search" /> Related searches
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {related.map((r) => (
                      <button
                        key={r}
                        onClick={() => search(r)}
                        className="flex items-center gap-3 rounded-full border border-white/10 px-4 py-2.5 text-left text-sm text-zinc-300 transition hover:border-white/25 hover:bg-white/[0.03] hover:text-white"
                      >
                        <Icon name="search" className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                        <span className="truncate">{r}</span>
                      </button>
                    ))}
                  </div>
                </>
              )}

              <nav className="mt-8 flex items-center justify-center gap-1 text-sm" aria-label="Result pages">
                <button
                  onClick={() => go(query, page)}
                  disabled={page === 0}
                  className="flex items-center gap-1 rounded-full px-4 py-2 text-zinc-300 hover:text-white disabled:invisible"
                >
                  ← Previous
                </button>
                {Array.from({ length: Math.min(MAX_PAGES, page + (hasMore ? 2 : 1)) }, (_, i) => i)
                  .slice(Math.max(0, page - 3))
                  .map((i) => (
                    <button
                      key={i}
                      onClick={() => go(query, i + 1)}
                      aria-current={i === page ? 'page' : undefined}
                      className={`h-9 w-9 rounded-full transition ${i === page ? 'bg-red-600 font-semibold text-white' : 'text-zinc-400 hover:bg-white/[0.06] hover:text-white'}`}
                    >
                      {i + 1}
                    </button>
                  ))}
                <button
                  onClick={() => go(query, page + 2)}
                  disabled={!hasMore || loadingCommunity}
                  title="Loads the next page from every source (uses about 10–20 Scrapingdog credits)"
                  className="flex items-center gap-1 rounded-full px-4 py-2 font-medium text-zinc-200 hover:text-white disabled:text-zinc-600"
                >
                  Next →
                </button>
              </nav>
              {!hasMore && !loadingCommunity && <p className="mt-2 text-center text-xs text-zinc-600">That&apos;s everything the sources have for this search.</p>}
            </div>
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
              <p className="text-sm text-zinc-500">None of your packages are mentioned in these results.</p>
            )}
          </Card>

          <Card title="How confidence is scored">
            <div className="space-y-2.5 text-xs text-zinc-400">
              <p>
                Each item gets a score from <span className="text-zinc-200">source trust</span> (35%), <span className="text-zinc-200">relevance</span> to
                your search or stack (35%), <span className="text-zinc-200">recency</span> (15%) and <span className="text-zinc-200">evidence</span> like a
                CVE ID or official advisory (15%). Corroboration by other sources adds to it; profile pages and contested claims lower it.
              </p>
              <p>Under 50% is moved to the end. Hover a score to see why.</p>
              <ul className="space-y-2 border-t border-white/[0.07] pt-2.5">
                {Object.entries(CREDIBILITY).map(([s, v]) => (
                  <li key={s} className="flex items-center justify-between">
                    <span className="text-zinc-300">{s}</span>
                    <CredibilityBar value={v} />
                  </li>
                ))}
              </ul>
            </div>
          </Card>

          <ScrapingdogStatus meta={scrapingdogMeta} loading={loadingCommunity} />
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
          The backend isn&apos;t reachable or has no API key, so only Hacker News and GitHub Advisories are shown. Start{' '}
          <code className="text-zinc-300">backend</code> with <code className="text-zinc-300">SCRAPINGDOG_API_KEYS</code> set for GitHub, X, Reddit, news and blog results.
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

// ① what the AI filter concluded about one item
function AiVerdict({ v }) {
  if (!v.is_threat)
    return v.confidence >= 0.7 ? <p className="mt-1.5 text-xs text-zinc-500">✦ AI: not a reported threat to a specific package</p> : null
  return (
    <div className="mt-2 rounded-lg border border-red-500/20 bg-red-500/[0.05] px-3 py-2 text-xs">
      <span className="font-semibold text-red-300">✦ AI: {AI_TYPE[v.type] ?? 'security threat'}</span>
      {v.packages.length > 0 && (
        <span className="ml-2 font-mono text-zinc-200">
          {v.packages.map((p) => `${p.name}${p.versions.length ? `@${p.versions.join(', ')}` : ''}`).join(' · ')}
        </span>
      )}
      {v.summary && <span className="mt-0.5 block text-zinc-400">{v.summary}</span>}
    </div>
  )
}

// Confidence score with its reasons on hover / focus
function Confidence({ value = 0, reasons = [] }) {
  const tone = value >= 0.75 ? 'text-emerald-400 bg-emerald-500' : value >= 0.5 ? 'text-amber-300 bg-amber-400' : 'text-red-400 bg-red-500'
  const [text, bar] = tone.split(' ')
  return (
    <span className="group/conf relative inline-flex items-center gap-2" tabIndex={0}>
      <span className="h-1 w-14 overflow-hidden rounded-full bg-white/10">
        <span className={`block h-full rounded-full ${bar}`} style={{ width: `${Math.round(value * 100)}%` }} />
      </span>
      <span className={`text-[11px] font-semibold tabular-nums ${text}`}>{Math.round(value * 100)}%</span>
      <span className="pointer-events-none absolute right-0 top-6 z-20 hidden w-64 rounded-xl border border-white/10 bg-zinc-950 p-3 text-[11px] leading-relaxed text-zinc-300 shadow-xl group-hover/conf:block group-focus/conf:block">
        <span className="mb-1 block font-semibold text-white">Confidence {Math.round(value * 100)}%</span>
        {reasons.map((r) => (
          <span key={r} className="block">
            · {r}
          </span>
        ))}
      </span>
    </span>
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
            {item.contested && <Tag tone="red">Contested claim</Tag>}
            <span className="ml-auto">
              <Confidence value={item.confidence} reasons={item.reasons} />
            </span>
          </div>

          <a href={safeHref(item.url)} target="_blank" rel="noreferrer noopener" className="mt-1 block font-semibold leading-snug text-white hover:text-red-300">
            {item.title}
            <Icon name="external" className="ml-1.5 inline h-3.5 w-3.5 opacity-0 transition group-hover:opacity-60" />
          </a>
          {item.snippet && <p className="mt-1 line-clamp-2 text-sm text-zinc-400">{item.snippet}</p>}
          {item.ai && <AiVerdict v={item.ai} />}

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
            {item.alsoOn?.length > 0 && <span className="text-[11px] text-zinc-500">also on {item.alsoOn.join(', ')}</span>}
            <span className="ml-auto flex items-center gap-4">
              {item.discussion && item.discussion !== item.url && (
                <a href={safeHref(item.discussion)} target="_blank" rel="noreferrer noopener" className="text-xs text-zinc-500 hover:text-white">
                  Discussion →
                </a>
              )}
            </span>
          </div>
          {item.url && !item.official && item.live && !item.googleLink && (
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
