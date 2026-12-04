// Accounts for SentinalZero.
//   Website: email + password → an HttpOnly session cookie (30 days). The browser never sees the token.
//   CLI:     `sentinalzero login` → device flow (like `gh auth login`): the CLI shows a code, the user approves
//            it on the website while logged in, the CLI receives its own personal token (szu_…).
// Passwords: scrypt with a random salt. Tokens: 32 random bytes; only their SHA-256 is stored.
import { createHash, randomBytes, randomInt, scrypt as scryptCb, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { HttpError } from './scrapingdog.js'

const scrypt = promisify(scryptCb)
const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }

export const COOKIE = 'sz_session'
const WEB_DAYS = 30
const CLI_DAYS = 180
const DEVICE_TTL_MS = 10 * 60_000

export const sha256 = (s) => createHash('sha256').update(String(s)).digest('hex')
export const newToken = () => `szu_${randomBytes(32).toString('base64url')}`
export const isUserToken = (s) => /^szu_[\w-]{40,}$/.test(String(s ?? ''))

const EMAIL = /^[^\s@<>()[\]\\,;:"]{1,64}@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i

export function normalizeEmail(email) {
  const e = String(email ?? '').trim().toLowerCase()
  if (e.length > 200 || !EMAIL.test(e)) throw new HttpError(400, 'Enter a valid email address')
  return e
}

export function checkPassword(pw) {
  const p = String(pw ?? '')
  if (p.length < 8) throw new HttpError(400, 'Password must be at least 8 characters')
  if (p.length > 200) throw new HttpError(400, 'Password is too long (max 200 characters)')
  return p
}

export async function hashPassword(pw) {
  const salt = randomBytes(16)
  const key = await scrypt(pw, salt, 32, SCRYPT)
  return `scrypt$${SCRYPT.N}$${salt.toString('base64')}$${key.toString('base64')}`
}

export async function verifyPassword(pw, stored) {
  const [alg, n, salt, key] = String(stored ?? '').split('$')
  if (alg !== 'scrypt' || !salt || !key) return false
  const want = Buffer.from(key, 'base64')
  const got = await scrypt(String(pw ?? ''), Buffer.from(salt, 'base64'), want.length, { ...SCRYPT, N: Number(n) })
  return got.length === want.length && timingSafeEqual(got, want)
}

// a fixed hash to compare against when the email doesn't exist, so response time doesn't reveal accounts
let DUMMY = null

export function parseCookies(header) {
  const out = {}
  for (const part of String(header ?? '').split(';')) {
    const i = part.indexOf('=')
    if (i <= 0) continue
    try {
      out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim())
    } catch {
      /* a malformed value is not a session: ignore it */
    }
  }
  return out
}

export function sessionCookie(token, { secure = true } = {}) {
  const attrs = [`${COOKIE}=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Strict', `Max-Age=${WEB_DAYS * 86400}`]
  if (secure) attrs.push('Secure')
  return attrs.join('; ')
}
export const clearCookie = ({ secure = true } = {}) => [`${COOKIE}=`, 'Path=/', 'HttpOnly', 'SameSite=Strict', 'Max-Age=0', ...(secure ? ['Secure'] : [])].join('; ')

const days = (d) => new Date(Date.now() + d * 86400_000).toISOString()
const publicUser = (u) => ({ id: u.id, email: u.email, createdAt: u.createdAt })

export function createAuth({ db, siteUrl, aiCallsPerDay = 200, searchesPerDay = 100, now = () => Date.now() }) {
  const failures = new Map() // email -> { count, until }
  const devices = new Map() // sha256(deviceCode) -> { userCode, name, expires, status, token?, email? }
  const byUserCode = new Map() // userCode -> device hash
  const aiUse = new Map() // `${day}|${userId}` -> calls

  function locked(email) {
    const f = failures.get(email)
    if (f?.until && f.until > now()) throw new HttpError(429, `Too many failed attempts — try again in ${Math.ceil((f.until - now()) / 60_000)} min`)
  }
  function failed(email) {
    const f = failures.get(email) ?? { count: 0, until: 0 }
    f.count++
    if (f.count >= 5) {
      f.until = now() + 15 * 60_000
      f.count = 0
    }
    failures.set(email, f)
    if (failures.size > 10_000) failures.delete(failures.keys().next().value)
  }

  async function issueWebToken(user) {
    const token = newToken()
    await db.addToken({ userId: user.id, kind: 'web', name: 'browser', hash: sha256(token), expiresAt: days(WEB_DAYS) })
    return token
  }

  return {
    async signup({ email, password }) {
      const e = normalizeEmail(email)
      const p = checkPassword(password)
      const user = await db.createUser({ email: e, passHash: await hashPassword(p) })
      if (!user) throw new HttpError(409, 'An account with this email already exists — log in instead')
      return { user: publicUser(user), token: await issueWebToken(user) }
    },

    async login({ email, password }) {
      const e = normalizeEmail(email)
      locked(e)
      const user = await db.userByEmail(e)
      DUMMY ??= await hashPassword('not-a-real-password')
      const ok = await verifyPassword(password, user?.passHash ?? DUMMY)
      if (!user || !ok) {
        failed(e)
        throw new HttpError(401, 'Wrong email or password')
      }
      failures.delete(e)
      return { user: publicUser(user), token: await issueWebToken(user) }
    },

    async logout(token) {
      if (token) await db.removeToken(sha256(token))
    },

    // token (cookie or Bearer) -> { user, token } or null
    async resolve(token) {
      if (!isUserToken(token)) return null
      const t = await db.tokenByHash(sha256(token))
      if (!t) return null
      const user = await db.userById(t.userId)
      if (!user) return null
      if (!t.lastUsedAt || now() - Date.parse(t.lastUsedAt) > 60 * 60_000) db.touchToken(t.id).catch(() => {})
      return { user: publicUser(user), tokenId: t.id, kind: t.kind }
    },

    /* ----- CLI device flow ----- */
    startDevice({ name }) {
      for (const [h, d] of devices) if (d.expires < now()) (devices.delete(h), byUserCode.delete(d.userCode))
      if (devices.size > 2000) throw new HttpError(503, 'Too many pending logins — try again in a few minutes')
      const deviceCode = randomBytes(32).toString('base64url')
      const ALPH = 'BCDFGHJKLMNPQRSTVWXZ23456789' // no vowels (no words), no 0/O/1/I
      let userCode
      do userCode = Array.from({ length: 8 }, () => ALPH[randomInt(ALPH.length)]).join('').replace(/^(.{4})/, '$1-')
      while (byUserCode.has(userCode))
      const d = { userCode, name: String(name ?? 'a computer').replace(/[^\w .@()-]/g, '').slice(0, 60) || 'a computer', expires: now() + DEVICE_TTL_MS, status: 'pending' }
      devices.set(sha256(deviceCode), d)
      byUserCode.set(userCode, sha256(deviceCode))
      return { deviceCode, userCode, verifyUrl: `${siteUrl}/link?code=${userCode}`, expiresIn: DEVICE_TTL_MS / 1000, interval: 3 }
    },

    // what the /link page shows before the user approves
    peekDevice(userCode) {
      const d = devices.get(byUserCode.get(String(userCode ?? '').toUpperCase()))
      if (!d || d.expires < now() || d.status !== 'pending') throw new HttpError(404, 'This code has expired or was already used. Run `sentinalzero login` again.')
      return { userCode: d.userCode, name: d.name, expiresAt: new Date(d.expires).toISOString() }
    },

    async approveDevice(userCode, user, approve = true) {
      const h = byUserCode.get(String(userCode ?? '').toUpperCase())
      const d = devices.get(h)
      if (!d || d.expires < now() || d.status !== 'pending') throw new HttpError(404, 'This code has expired or was already used. Run `sentinalzero login` again.')
      if (!approve) {
        d.status = 'denied'
        return { ok: true }
      }
      const token = newToken()
      await db.addToken({ userId: user.id, kind: 'cli', name: `CLI on ${d.name}`, hash: sha256(token), expiresAt: days(CLI_DAYS) })
      Object.assign(d, { status: 'approved', token, email: user.email })
      return { ok: true }
    },

    pollDevice(deviceCode) {
      const h = sha256(deviceCode ?? '')
      const d = devices.get(h)
      if (!d || d.expires < now()) return { status: 'expired' }
      if (d.status === 'pending') return { status: 'pending' }
      devices.delete(h)
      byUserCode.delete(d.userCode)
      return d.status === 'approved' ? { status: 'approved', token: d.token, email: d.email } : { status: 'denied' }
    },

    /* ----- per-user budget for web searches (the owner's Scrapingdog credits) ----- */
    chargeSearch(userId) {
      const key = `search|${new Date(now()).toISOString().slice(0, 10)}|${userId}`
      const n = (aiUse.get(key) ?? 0) + 1
      if (n > searchesPerDay) throw new HttpError(429, `Daily web search limit reached (${searchesPerDay}). Try again tomorrow.`)
      aiUse.set(key, n)
      return { used: n, limit: searchesPerDay }
    },

    /* ----- per-user AI budget (the owner's Groq key) ----- */
    chargeAI(userId) {
      const key = `${new Date(now()).toISOString().slice(0, 10)}|${userId}`
      const n = (aiUse.get(key) ?? 0) + 1
      if (n > aiCallsPerDay) throw new HttpError(429, `Daily AI limit reached (${aiCallsPerDay} calls). Add your own Groq key with \`sentinalzero login --groq\`, or try tomorrow.`)
      aiUse.set(key, n)
      if (aiUse.size > 20_000) aiUse.delete(aiUse.keys().next().value)
      return { used: n, limit: aiCallsPerDay }
    },
  }
}
