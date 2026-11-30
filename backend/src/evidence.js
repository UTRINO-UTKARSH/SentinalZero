// Analyst agent (first pass): fetch one source through Scrapingdog and pull out the claims that matter.
//   - Web Scraping API (/scrape, 1 credit) for blogs, GitHub issues, Reddit threads
//   - X Post Scraper API (/x/post, 5 credits) for x.com / twitter.com status links
import { HttpError } from './scrapingdog.js'
import { isGoogleRedirect, resolveRedirect, tweetIdFrom } from './signals.js'

const RED_FLAGS = [
  'malware', 'malicious', 'obfuscated', 'compromised', 'hijack', 'backdoor', 'postinstall', 'preinstall',
  'exfiltrat', 'wallet', 'crypto', 'token', 'credential', 'phishing', 'stealer', 'remote code execution', 'rce',
]

export function htmlToText(html) {
  return html
    .replace(/<(script|style|noscript|svg|template)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(p|div|li|h\d|tr|pre)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim()
}

const decode = (s) => htmlToText(s ?? '')

export function extractClaims(text) {
  const lower = text.toLowerCase()
  const packages = [...new Set([...text.matchAll(/(?<![\w/])(@?[a-z0-9][\w.-]*(?:\/[\w.-]+)?)@(\d+\.\d+\.\d+[\w.-]*)/gi)].map((m) => `${m[1]}@${m[2]}`))].slice(0, 20)
  const ids = [
    ...new Set([
      ...(text.match(/CVE-\d{4}-\d{4,7}/gi) ?? []).map((s) => s.toUpperCase()),
      ...(text.match(/GHSA(?:-[23456789cfghjmpqrvwx]{4}){3}/gi) ?? []).map((s) => s.toLowerCase().replace(/^ghsa/, 'GHSA')),
      ...(text.match(/MAL-\d{4}-\d+/gi) ?? []).map((s) => s.toUpperCase()),
    ]),
  ].slice(0, 20)
  const keywords = RED_FLAGS.map((k) => ({ keyword: k, count: lower.split(k).length - 1 })).filter((k) => k.count > 0)
  const sentences = text.split(/(?<=[.!?])\s+|\n/)
  const excerpts = sentences
    .filter((s) => s.length > 30 && RED_FLAGS.some((k) => s.toLowerCase().includes(k)))
    .slice(0, 4)
    .map((s) => (s.length > 280 ? `${s.slice(0, 277)}…` : s.trim()))
  return { packages, ids, keywords, excerpts }
}

export async function analyzeSource(sd, rawUrl) {
  let url
  try {
    url = new URL(rawUrl)
  } catch {
    throw new HttpError(400, 'Invalid url')
  }
  if (!/^https?:$/.test(url.protocol)) throw new HttpError(400, 'Only http(s) URLs can be analyzed')

  // Google redirect links: try to resolve (free); never spend credits scraping Google's bot-check page
  if (isGoogleRedirect(url.href)) {
    const real = await resolveRedirect(url.href, sd.fetch)
    if (isGoogleRedirect(real)) throw new HttpError(422, "Google didn't reveal the real link for this result. Open it in your browser instead.")
    url = new URL(real)
  }

  const tweetId = tweetIdFrom(url.href)
  if (tweetId) {
    const { data: p, cached } = await sd.call('x/post', { tweetId })
    const text = p.tweet ?? ''
    return {
      url: url.href,
      title: `${p.profile_name ?? 'X post'} (@${String(p.profile_handle ?? '').replace(/^@/, '')})`,
      description: text.slice(0, 300),
      via: 'Scrapingdog · X Post Scraper',
      cached,
      ...extractClaims(text),
    }
  }

  const { data: html, cached } = await sd.call('scrape', { url: url.href, dynamic: 'false' }, { json: false })
  const title = decode(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]).slice(0, 200)
  const description = decode(html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)/i)?.[1]).slice(0, 300)
  const text = htmlToText(html).slice(0, 60_000)
  return { url: url.href, title, description, via: 'Scrapingdog · Web Scraping API', cached, ...extractClaims(text) }
}
