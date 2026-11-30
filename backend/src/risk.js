// Fintech risk: turns a finding into a priority (0-100) and an estimated money-at-risk, using the
// app profile the user fills in (what the app handles, and how much value it moves).
// It is a transparent estimate, not an actuarial model: every factor is returned so the UI can show it.

export const HANDLES = {
  wallet: 'Wallet keys / transaction signing',
  payments: 'Card or UPI payments',
  kyc: 'KYC / personal data',
  trading: 'Trading / order execution',
  admin: 'Internal admin tools only',
}

// Packages that sit directly on keys, signing or money maths
const CRYPTO = /^(ethers|web3|viem|wagmi|bitcoinjs-lib|bip32|bip39|hdkey|elliptic|secp256k1|tweetnacl|crypto-js|bn\.js|big\.js|bignumber\.js|@solana\/.+|@ethersproject\/.+|@noble\/.+|@scure\/.+|eth-account|eth-abi|eth-keys|pycryptodome|ecdsa|bitcoinlib|solana|web3\.py)$/i

export function cleanProfile(p) {
  const handles = (Array.isArray(p?.handles) ? p.handles : []).filter((h) => HANDLES[h])
  const v = Number(p?.valueAtRisk)
  return { handles: [...new Set(handles)], valueAtRisk: Number.isFinite(v) && v > 0 ? Math.min(v, 1e15) : null, currency: p?.currency === 'USD' ? 'USD' : 'INR' }
}

const IMPACT = { critical: 0.6, high: 0.35, medium: 0.12, low: 0.04, unknown: 0.1, none: 0 }
const BASE_LIKELIHOOD = { critical: 0.2, high: 0.1, medium: 0.03, low: 0.01, unknown: 0.05, none: 0 }

// v: normalised vuln { severity, cvss, epss, kev, malicious }, r: package { name, direct, dev }
export function assess(v, r, profile) {
  const severity = v.cvssSeverity ?? v.severity ?? 'unknown'
  const impact = v.malicious ? 1 : (IMPACT[severity] ?? 0.1)
  const likelihood = v.malicious ? 1 : v.kev ? 0.95 : v.epss != null ? Math.max(0.02, v.epss) : (BASE_LIKELIHOOD[severity] ?? 0.05)
  // dev tools don't ship to users, but malware in them still runs on dev machines and CI
  const exposure = r.dev ? (v.malicious ? 0.8 : 0.15) : r.direct === false ? 0.7 : 1
  let sensitivity = 1
  const why = []
  if (profile.handles.includes('wallet') && CRYPTO.test(r.name)) {
    sensitivity = 1.6
    why.push('touches keys / signing in a wallet app')
  } else if (profile.handles.some((h) => h === 'payments' || h === 'trading' || h === 'wallet')) {
    sensitivity = 1.2
    why.push('runs in an app that moves money')
  } else if (profile.handles.includes('kyc')) {
    sensitivity = 1.15
    why.push('runs in an app holding personal data')
  } else if (profile.handles.length && profile.handles.every((h) => h === 'admin')) {
    sensitivity = 0.6
    why.push('internal tools only')
  }
  if (v.kev) why.push('exploited in the wild (CISA KEV)')
  else if (v.epss != null && v.epss >= 0.1) why.push(`${Math.round(v.epss * 100)}% chance of exploitation in 30 days (EPSS)`)
  if (r.dev) why.push('dev dependency')
  else if (r.direct === false) why.push('indirect dependency')

  const risk = Math.min(1, impact * likelihood * exposure * sensitivity)
  let priority = Math.round(100 * Math.min(1, (impact * 0.6 + likelihood * 0.4) * exposure * sensitivity))
  if (v.kev) priority = Math.max(priority, 85)
  if (v.malicious) priority = Math.max(priority, r.dev ? 90 : 100)

  const money = profile.valueAtRisk ? Math.round(profile.valueAtRisk * risk) : null
  return {
    priority,
    risk: Number(risk.toFixed(4)),
    moneyAtRisk: money == null ? null : { low: Math.round(money * 0.5), high: Math.round(money * 1.5), currency: profile.currency },
    factors: { impact, likelihood: Number(likelihood.toFixed(3)), exposure, sensitivity },
    why,
    compliance: compliance(v, severity, profile),
  }
}

function compliance(v, severity, profile) {
  const serious = v.malicious || v.kev || severity === 'critical' || severity === 'high'
  if (!serious) return []
  const out = []
  if (profile.handles.includes('payments')) out.push({ id: 'PCI DSS 4.0 · 6.3.3', note: 'Critical and high-risk security patches must be installed within one month of release.' })
  if (profile.handles.includes('kyc')) out.push({ id: 'DPDP Act 2023 (India)', note: 'A breach of personal data must be reported to the Data Protection Board and affected users.' })
  if (v.kev) out.push({ id: 'CISA KEV', note: `Listed as exploited in the wild${v.kev.dueDate ? `; US federal remediation due ${v.kev.dueDate}` : ''}.` })
  return out
}

export function totals(results, profile) {
  let low = 0
  let high = 0
  for (const r of results) for (const v of r.vulns ?? []) if (v.assessment?.moneyAtRisk) ((low += v.assessment.moneyAtRisk.low), (high += v.assessment.moneyAtRisk.high))
  return profile.valueAtRisk ? { low, high, currency: profile.currency, cappedAt: profile.valueAtRisk } : null
}
