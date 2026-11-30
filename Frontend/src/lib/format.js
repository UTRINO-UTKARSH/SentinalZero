// ₹ amounts in Indian units (lakh = 1e5, crore = 1e7)
export function inr(n) {
  if (!n) return '₹0'
  if (n >= 1e7) return `₹${trim(n / 1e7)}Cr`
  if (n >= 1e5) return `₹${trim(n / 1e5)}L`
  return `₹${n.toLocaleString('en-IN')}`
}

function trim(x) {
  return x.toFixed(x < 10 ? 1 : 0).replace(/\.0$/, '')
}

export function inrRange({ low, high }) {
  if (!high) return '₹0'
  return `${inr(low)} – ${inr(high)}`
}

export function leadTime(timeline) {
  const ours = timeline.find((e) => e.ours)
  const official = timeline.find((e) => e.official)
  if (!ours || !official) return null
  const mins = (new Date(official.t) - new Date(ours.t)) / 60000
  if (mins <= 0) return null
  const h = Math.floor(mins / 60)
  const m = Math.round(mins % 60)
  return h ? `${h}h ${m}m` : `${m}m`
}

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

export function fmtTime(t) {
  return new Date(t).toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'UTC',
  }) + ' UTC'
}
