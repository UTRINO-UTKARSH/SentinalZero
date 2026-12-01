// Accept website logins made with Clerk: verify Clerk's session token (an RS256 JWT) against Clerk's public
// keys (JWKS). No Clerk SDK and no secret key needed — only the publishable key, which is public anyway.
//   Render → Environment: CLERK_PUBLISHABLE_KEY = the same pk_test_… / pk_live_… as the frontend's
//   VITE_CLERK_PUBLISHABLE_KEY
import { createPublicKey, verify } from 'node:crypto'

const b64json = (s) => JSON.parse(Buffer.from(s, 'base64url').toString('utf8'))
export const looksLikeJwt = (s) => /^ey[\w-]+\.ey[\w-]+\.[\w-]+$/.test(String(s ?? ''))

// pk_test_<base64("my-app-12.clerk.accounts.dev$")> -> https://my-app-12.clerk.accounts.dev
export function issuerFromPublishableKey(pk) {
  const m = /^pk_(test|live)_(.+)$/.exec(String(pk ?? '').trim())
  if (!m) return null
  try {
    const host = Buffer.from(m[2], 'base64').toString('utf8').replace(/\$$/, '')
    return /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(host) ? `https://${host}` : null
  } catch {
    return null
  }
}

export function createClerkVerifier({ publishableKey, issuer, authorizedParties = [], fetchImpl = fetch, now = () => Date.now() } = {}) {
  const iss = (issuer || issuerFromPublishableKey(publishableKey) || '').replace(/\/$/, '')
  if (!iss) return null
  const parties = new Set(authorizedParties.map((o) => o.trim().replace(/\/$/, '')).filter(Boolean))
  let keys = null
  let fetchedAt = 0

  async function keyFor(kid) {
    const stale = now() - fetchedAt > 60 * 60_000
    if (!keys || stale || !keys.has(kid)) {
      // refetch at most once a minute (handles Clerk key rotation without hammering it)
      if (keys && now() - fetchedAt < 60_000 && !stale) return keys.get(kid) ?? null
      const res = await fetchImpl(`${iss}/.well-known/jwks.json`, { signal: AbortSignal.timeout(10_000) })
      if (!res.ok) throw new Error(`Clerk keys unavailable (${res.status})`)
      const { keys: list = [] } = await res.json()
      keys = new Map(list.filter((k) => k.kty === 'RSA').map((k) => [k.kid, createPublicKey({ key: k, format: 'jwk' })]))
      fetchedAt = now()
    }
    return keys.get(kid) ?? null
  }

  return {
    issuer: iss,
    // -> { sub, email } or null when the token is not a valid, current Clerk session for this app
    async verify(token) {
      if (!looksLikeJwt(token)) return null
      const [h, p, s] = token.split('.')
      let header, claims
      try {
        header = b64json(h)
        claims = b64json(p)
      } catch {
        return null
      }
      if (header.alg !== 'RS256' || !header.kid) return null
      const key = await keyFor(header.kid)
      if (!key || !verify('RSA-SHA256', Buffer.from(`${h}.${p}`), key, Buffer.from(s, 'base64url'))) return null
      const t = Math.floor(now() / 1000)
      if (claims.iss !== iss) return null
      if (typeof claims.exp !== 'number' || claims.exp < t - 5) return null
      if (typeof claims.nbf === 'number' && claims.nbf > t + 5) return null
      if (claims.azp && parties.size && !parties.has(claims.azp)) return null
      if (typeof claims.sub !== 'string' || !claims.sub) return null
      return { sub: claims.sub, email: typeof claims.email === 'string' ? claims.email : null }
    },
  }
}
