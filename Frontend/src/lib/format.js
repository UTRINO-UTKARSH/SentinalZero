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
