// Push new alerts to a webhook (Discord, Slack, or any URL that accepts JSON).
// The URL comes only from the server's environment (ALERT_WEBHOOK_URL), never from a request,
// so the API can't be used to make the server call arbitrary addresses.

const ICON = { critical: '🔴', high: '🟠', medium: '🟡', low: '⚪' }

export function webhookKind(url) {
  try {
    const u = new URL(url)
    if (u.protocol !== 'https:') return null
    if (/(^|\.)discord(app)?\.com$/.test(u.hostname) && u.pathname.startsWith('/api/webhooks/')) return 'discord'
    if (u.hostname === 'hooks.slack.com') return 'slack'
    return 'json'
  } catch {
    return null
  }
}

const line = (a) => `${ICON[a.severity] ?? '•'} **${a.package}${a.version ? `@${a.version}` : ''}** — ${a.title}${a.detail ? ` (${a.detail})` : ''}${a.url ? ` ${a.url}` : ''}`

export function formatAlerts(kind, alerts, appName = 'your app') {
  const head = `SentinalZero: ${alerts.length} new alert${alerts.length === 1 ? '' : 's'} for ${appName}`
  const body = alerts.slice(0, 15).map(line)
  if (alerts.length > 15) body.push(`…and ${alerts.length - 15} more in the dashboard`)
  if (kind === 'discord') return { content: `${head}\n${body.join('\n')}`.slice(0, 1990), allowed_mentions: { parse: [] } }
  if (kind === 'slack') return { text: `${head}\n${body.join('\n').replace(/\*\*/g, '*')}` }
  return { app: appName, alerts }
}

export function makeNotifier(url, { fetchImpl = fetch, log = console } = {}) {
  const kind = url ? webhookKind(url) : null
  if (url && !kind) log.warn?.('ALERT_WEBHOOK_URL must be an https:// URL — webhook alerts are off.')
  const notify = async (alerts, appName) => {
    if (!kind || !alerts.length) return { sent: false }
    try {
      const res = await fetchImpl(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(formatAlerts(kind, alerts, appName)),
        redirect: 'manual',
        signal: AbortSignal.timeout(10_000),
      })
      if (!res.ok) throw new Error(`webhook responded ${res.status}`)
      return { sent: true }
    } catch (e) {
      log.warn?.(`Alert webhook failed: ${e.message}`)
      return { sent: false, error: e.message }
    }
  }
  notify.configured = Boolean(kind)
  notify.kind = kind
  return notify
}
