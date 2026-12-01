
const BREVO_URL = 'https://api.brevo.com/v3/smtp/email'

const escapeHtml = (value = '') =>
  String(value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[char])

const safeLink = (value) => {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' ? url.href : null
  } catch {
    return null
  }
}

const severityColor = {
  critical: '#dc2626',
  high: '#ea580c',
  medium: '#ca8a04',
  low: '#64748b',
}

function buildEmail(alerts, appName) {
  const rows = alerts.slice(0, 15).map((alert) => {
    const severity = String(alert.severity ?? 'unknown').toLowerCase()
    const color = severityColor[severity] ?? '#64748b'
    const packageName = `${alert.package ?? 'Unknown'}${alert.version ? `@${alert.version}` : ''}`
    const link = safeLink(alert.url)

    return `
      <tr>
        <td style="padding:16px 0;border-bottom:1px solid #e5e7eb;">
          <div style="font-weight:700;color:#111827;">
            ${escapeHtml(packageName)}
          </div>
          <div style="margin-top:6px;color:${color};font-size:12px;font-weight:700;text-transform:uppercase;">
            ${escapeHtml(severity)}
          </div>
          <div style="margin-top:8px;color:#374151;">
            ${escapeHtml(alert.title ?? 'Security alert')}
          </div>
          ${alert.detail ? `<div style="margin-top:5px;color:#6b7280;font-size:13px;">${escapeHtml(alert.detail)}</div>` : ''}
          ${link ? `<div style="margin-top:8px;"><a href="${escapeHtml(link)}" style="color:#2563eb;">View advisory</a></div>` : ''}
        </td>
      </tr>
    `
  }).join('')

  const extra = alerts.length > 15
    ? `<p style="color:#6b7280;">And ${alerts.length - 15} more alert(s).</p>`
    : ''

  return `
    <!doctype html>
    <html>
      <body style="margin:0;padding:32px 16px;background:#f3f4f6;font-family:Arial,sans-serif;">
        <div style="max-width:620px;margin:auto;background:#ffffff;border-radius:12px;padding:28px;">
          <div style="font-size:22px;font-weight:800;color:#111827;">
            SENTINALZERO
          </div>
          <div style="margin-top:8px;color:#6b7280;font-size:13px;">
            SECURITY NOTIFICATION
          </div>
          <h2 style="margin-top:28px;color:#111827;">
            ${alerts.length} new security alert${alerts.length === 1 ? '' : 's'}
          </h2>
          <p style="color:#4b5563;">
            New security findings were detected for
            <strong>${escapeHtml(appName)}</strong>.
          </p>
          <table style="width:100%;border-collapse:collapse;">
            ${rows}
          </table>
          ${extra}
          <p style="margin-top:28px;color:#9ca3af;font-size:12px;">
            Sent automatically by SentinalZero. Please review the advisory
            and verify the recommended remediation before applying changes.
          </p>
        </div>
      </body>
    </html>
  `
}

export function makeEmailNotifier({
  apiKey,
  senderEmail,
  senderName = 'SentinalZero',
  recipientEmail,
  fetchImpl = fetch,
  log = console,
} = {}) {
  const configured = Boolean(
    apiKey?.trim() &&
    senderEmail?.trim() &&
    recipientEmail?.trim()
  )

  const notify = async (alerts, appName = 'your app') => {
    if (!configured || !alerts?.length) {
      return { sent: false }
    }

    const safeAppName = String(appName).replace(/[\r\n]/g, ' ').slice(0, 80)
    const subject = `SentinalZero: ${alerts.length} new security alert${alerts.length === 1 ? '' : 's'} - ${safeAppName}`

    try {
      const response = await fetchImpl(BREVO_URL, {
        method: 'POST',
        headers: {
          'accept': 'application/json',
          'api-key': apiKey,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          sender: {
            name: senderName,
            email: senderEmail,
          },
          to: [{ email: recipientEmail }],
          subject,
          htmlContent: buildEmail(alerts, safeAppName),
          textContent: [
            `SentinalZero security alerts for ${safeAppName}`,
            '',
            ...alerts.slice(0, 15).map((a) =>
              `[${a.severity}] ${a.package}${a.version ? `@${a.version}` : ''}: ${a.title}${a.url ? ` - ${a.url}` : ''}`
            ),
          ].join('\n'),
        }),
        redirect: 'manual',
        signal: AbortSignal.timeout(10_000),
      })

      if (!response.ok) {
        const message = await response.text()
        throw new Error(`Brevo responded ${response.status}: ${message.slice(0, 300)}`)
      }

      return { sent: true }
    } catch (error) {
      log.warn?.(`Brevo email notification failed: ${error.message}`)
      return { sent: false, error: error.message }
    }
  }

  notify.configured = configured
  return notify
}
