// Which picture stands for the organisation behind a news item.
//   - a GitHub repository or profile link: that owner's GitHub avatar
//   - anything else: the site's own icon, asked from the site itself (no favicon service in between)
// null when we can't tell who published it; the caller then shows the source's letter badge.

// first path segments on github.com that are GitHub's own pages, not an owner
const GITHUB_PAGES = new Set(['advisories', 'topics', 'orgs', 'security', 'blog', 'features', 'search', 'marketplace', 'collections', 'trending', 'about'])

export function avatarFor(url) {
  let u
  try {
    u = new URL(url)
  } catch {
    return null
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null
  const host = u.hostname.toLowerCase()
  if (!host.includes('.') || /^[\d.]+$/.test(host) || host.startsWith('[')) return null
  // an unresolved Google redirect: the icon would be Google's, not the publisher's
  if (/(^|\.)google\.com$/.test(host) && /^\/(url|goto)$/.test(u.pathname)) return null

  if (host === 'github.com' || host === 'www.github.com') {
    const parts = u.pathname.split('/').filter(Boolean)
    const first = parts[0] === 'orgs' ? parts[1] : parts[0]
    const owner = first && /^[a-z\d](?:[a-z\d-]{0,38})$/i.test(first) && !GITHUB_PAGES.has(first.toLowerCase()) ? first : 'github'
    return `https://github.com/${owner}.png?size=72`
  }
  return `https://${host}/favicon.ico`
}
