// Background watcher + alert history (backend). The watcher re-tests the packages on a schedule and
// pushes new findings to a Discord/Slack webhook configured on the server (ALERT_WEBHOOK_URL).
import { apiGet, apiPost } from './backend'

export const getWatch = () => apiGet('/api/watch')

export const setWatch = ({ enabled, appName, packages, profile }) =>
  apiPost('/api/watch', {
    enabled,
    appName,
    profile,
    packages: packages?.map(({ name, version, range, ecosystem, direct, dev, via, chain, ref }) => ({ name, version, range, ecosystem, direct, dev, via, chain, ref })),
  })

export const runWatch = () => apiPost('/api/watch/run', {})

// { alerts: [{ record, prev, hash }], integrity: { ok, count, brokenAt, reason } }
export const getAlerts = () => apiGet('/api/alerts?limit=300')

export const HANDLES = {
  wallet: 'Wallet keys / transaction signing',
  payments: 'Card or UPI payments',
  kyc: 'KYC / personal data',
  trading: 'Trading / order execution',
  admin: 'Internal admin tools only',
}

// Fix reports uploaded by the CLI (sentinalzero fix --upload)
export const getFixReports = () => apiGet('/api/fix-reports')
export const getFixReport = (id) => apiGet(`/api/fix-report?id=${encodeURIComponent(id)}`)
