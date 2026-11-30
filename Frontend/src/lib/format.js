export function timeAgo(t) {
  if (!t) return 'date unknown'
  const s = (Date.now() - new Date(t).getTime()) / 1000
  if (s < 60) return 'just now'
  const units = [
    ['y', 31536000],
    ['mo', 2592000],
    ['d', 86400],
    ['h', 3600],
    ['m', 60],
  ]
  for (const [u, n] of units) if (s >= n) return `${Math.floor(s / n)}${u} ago`
}

// Only http(s) links are rendered. Anything else (javascript:, data:, vbscript:…) from a scraped or
// third-party source becomes no link at all, so a poisoned URL can never run code when clicked.
export function safeHref(url) {
  try {
    const u = new URL(String(url ?? ''))
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : undefined
  } catch {
    return undefined
  }
}

// ₹ amounts in Indian units (lakh = 1e5, crore = 1e7); $ amounts in K / M
export function money(n, currency = 'INR') {
  if (n == null) return '—'
  const trim = (x) => x.toFixed(x < 10 ? 1 : 0).replace(/\.0$/, '')
  if (currency === 'USD') {
    if (n >= 1e6) return `$${trim(n / 1e6)}M`
    if (n >= 1e3) return `$${trim(n / 1e3)}K`
    return `$${Math.round(n)}`
  }
  if (n >= 1e7) return `₹${trim(n / 1e7)} Cr`
  if (n >= 1e5) return `₹${trim(n / 1e5)} L`
  return `₹${Math.round(n).toLocaleString('en-IN')}`
}

export const moneyRange = (m) => (m ? `${money(m.low, m.currency)} – ${money(m.high, m.currency)}` : '—')
