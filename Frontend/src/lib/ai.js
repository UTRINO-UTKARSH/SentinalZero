// AI features (Groq, via our backend). Everything here is optional: when GROQ_API_KEY isn't set
// the backend answers 503 and the app falls back to its non-AI behaviour.
import { useEffect, useState } from 'react'
import { apiGet, apiPost } from './backend'
import { communitySignals, fastSources } from './news'

let statusPromise = null

// { configured, model, error } — fetched once per page load
export function getAiStatus() {
  statusPromise ??= apiGet('/api/ai/status').catch(() => {
    statusPromise = null // ask again next time instead of leaving AI off for the whole visit
    return { configured: false }
  })
  return statusPromise
}

export function useAiStatus() {
  const [status, setStatus] = useState(null)
  useEffect(() => {
    let alive = true
    getAiStatus().then((s) => alive && setStatus(s))
    return () => {
      alive = false
    }
  }, [])
  return status // null while loading
}

// AI features work on npm / PyPI packages; with a lockfile, direct dependencies come first (max 300)
const toStack = (packages) =>
  packages
    .filter((p) => p.ecosystem === 'npm' || p.ecosystem === 'pypi')
    .sort((a, b) => Number(b.direct !== false) - Number(a.direct !== false))
    .slice(0, 300)
    .map(({ name, version, ecosystem }) => ({ name, version: version ?? null, ecosystem }))

// ① classify news items and get verified suspects / early warnings for the stack
export function aiFilter(items, packages, appName, profile, investigate = false) {
  return apiPost('/api/ai/filter', {
    appName,
    profile,
    investigate,
    items: items.map(({ id, source, title, snippet, url }) => ({ id, source, title, snippet: snippet ?? '', url })),
    packages: toStack(packages),
  })
}

// ② messy text -> verified package list
export function aiParse(text, ecosystem) {
  return apiPost('/api/ai/parse', { text, ecosystem })
}

// ③ question -> query plan for each source
export function aiSearch(q, packages) {
  return apiPost('/api/ai/search', { q, packages: toStack(packages) })
}

// Questions and longer phrases benefit from smart search; a bare package name or CVE doesn't
export const isQuestion = (q) => /\?\s*$/.test(q) || q.trim().split(/\s+/).length >= 3

// Statuses worth alerting on
export const ALERT_STATUSES = new Set(['early-warning', 'confirmed', 'single-source', 'unknown-version', 'source-unavailable'])

// Scan the latest community news for the user's stack and return verified suspects.
// Uses Scrapingdog (~20 credits unless cached) + Groq.
export async function scanForEarlyWarnings(packages, appName, profile) {
  const [fast, community] = await Promise.all([fastSources({ query: '' }), communitySignals('', packages.filter((p) => p.direct !== false))])
  const items = [...community.items.filter((i) => i.live), ...fast.items.filter((i) => !i.official)].slice(0, 20) // small batches keep Groq under its rate limit
  const r = await aiFilter(items, packages, appName, profile, true)
  return { ...r, scannedAt: new Date().toISOString(), scanned: items.length }
}
