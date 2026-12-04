// Where a report comes from, whether two reports are really one, and the full text behind a link.
// Credibility is a fixed table in code: no model gets to say how trustworthy a source is.
import { htmlToText } from '../evidence.js'
import { isGoogleRedirect, tweetIdFrom } from '../signals.js'

export const TIERS = ['official', 'research', 'unknown', 'community']
const OFFICIAL = /(^|\.)(nvd\.nist\.gov|cisa\.gov|osv\.dev)$/
const COMMUNITY = /(^|\.)(reddit\.com|x\.com|twitter\.com|news\.ycombinator\.com|medium\.com|dev\.to|youtube\.com|facebook\.com|t\.me)$/
const RESEARCH = /(^|\.)(npmjs\.com|pypi\.org|socket\.dev|snyk\.io|aikido\.dev|stepsecurity\.io|wiz\.io|sonatype\.com|checkmarx\.com|reversinglabs\.com|jfrog\.com|datadoghq\.com|github\.blog|bleepingcomputer\.com|thehackernews\.com|securityweek\.com|theregister\.com)$/

const parsed = (url) => {
  try {
    return new URL(url)
  } catch {
    return null
  }
}
const hostOf = (url) => parsed(url)?.hostname.replace(/^www\./, '') ?? url

export function sourceTier(url) {
  const u = parsed(url)
  if (!u) return 'unknown'
  const host = hostOf(url)
  if (OFFICIAL.test(host) || (host === 'github.com' && /^\/(advisories|[^/]+\/[^/]+\/security\/advisories)\//.test(u.pathname))) return 'official'
  if (RESEARCH.test(host)) return 'research'
  if (COMMUNITY.test(host) || host === 'github.com') return 'community'
  return 'unknown'
}

const shingles = (s, n) => {
  const w = String(s ?? '').toLowerCase().match(/[a-z0-9]{3,}/g) ?? []
  return new Set(w.slice(0, Math.max(0, w.length - n + 1)).map((_, i) => w.slice(i, i + n).join(' ')))
}
const overlap = (a, b) => {
  if (!a.size || !b.size) return 0
  let n = 0
  for (const x of a) if (b.has(x)) n++
  return n / Math.min(a.size, b.size)
}
const bare = (u) => String(u).replace(/[.,/]+$/, '')
const linksIn = (s) => new Set((String(s ?? '').match(/https?:\/\/[^\s"'<>)]+/g) ?? []).map(bare))

// Number the independent origins: same site, same headline, copied text, or one citing the other = one origin
export function groupOrigins(sources) {
  const parent = sources.map((_, i) => i)
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])))
  const body = (s) => `${s.snippet ?? ''} ${s.text ?? ''}`
  for (let i = 0; i < sources.length; i++) {
    for (let j = i + 1; j < sources.length; j++) {
      const [a, b] = [sources[i], sources[j]]
      const same =
        hostOf(a.url) === hostOf(b.url) ||
        overlap(shingles(a.title, 2), shingles(b.title, 2)) >= 0.7 ||
        (a.text && b.text && overlap(shingles(a.text, 6), shingles(b.text, 6)) >= 0.4) ||
        linksIn(body(a)).has(bare(b.url)) ||
        linksIn(body(b)).has(bare(a.url))
      if (same) parent[find(i)] = find(j)
    }
  }
  const ids = new Map()
  return sources.map((_, i) => {
    const root = find(i)
    if (!ids.has(root)) ids.set(root, ids.size + 1)
    return ids.get(root)
  })
}

// a heuristic: it catches the blunt attempts only
const INJECTION = /ignore (all |any )?(the )?(previous|prior|above) (instructions|prompts)|disregard (all |the )?(previous|above)|you are now (a|an)\b|system prompt|(mark|report|classify) (this|it|the package) as (safe|verified|clean|malicious)|"?provisional_verdict"?\s*:/i
export const looksInjected = (s) => INJECTION.test(String(s ?? ''))

// Full text through Scrapingdog, so this server never opens an address taken from a web page
export async function fetchSourceText(sd, url) {
  if (!/^https?:\/\//i.test(url) || isGoogleRedirect(url)) throw new Error('link cannot be read')
  const tweetId = tweetIdFrom(url)
  if (tweetId) return String((await sd.call('x/post', { tweetId })).data.tweet ?? '')
  const { data } = await sd.call('scrape', { url, dynamic: 'false' }, { json: false })
  return htmlToText(String(data)).slice(0, 20_000)
}

// the sentences worth showing the parliament: those naming the package, an id or a version
export function excerpt(text, name, max) {
  const parts = String(text ?? '').split(/(?<=[.!?])\s+|\n/)
  const hit = parts.filter((s) => s.toLowerCase().includes(name.toLowerCase()) || /\b(CVE|GHSA|MAL)-|\b\d+\.\d+\.\d+/.test(s))
  return (hit.length ? hit : parts).join(' ').slice(0, max)
}
