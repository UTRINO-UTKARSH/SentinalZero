// Calls to our own backend (/api/*, proxied to ../backend in development).
// When someone is signed in with Clerk, their session token is attached so the backend knows who it is
// (used for their CLI fix reports and for approving `sentinalzero login`).

let authFor = null // async () => token | null — set by <AuthBridge /> once Clerk is ready
let markReady
const ready = new Promise((resolve) => (markReady = resolve))
const READY_WAIT_MS = 5000 // don't hold public calls forever if Clerk never loads
export function setAuthSource(fn) {
  authFor = fn
  markReady()
}

async function call(path, init = {}) {
  let res
  try {
    // the home page's advisories are public: don't make visitors wait for sign-in to load
    if (!path.startsWith('/api/advisories')) await Promise.race([ready, new Promise((resolve) => setTimeout(resolve, READY_WAIT_MS))])
    const token = authFor ? await authFor().catch(() => null) : null
    const headers = { ...(init.headers ?? {}) }
    if (token) headers.Authorization = `Bearer ${token}`
    res = await fetch(path, { ...init, headers })
  } catch {
    throw new Error('SentinalZero backend is unreachable')
  }
  const isJson = res.headers.get('content-type')?.includes('application/json')
  const body = isJson ? await res.json().catch(() => ({})) : {}
  // A plain-text 502/504 comes from the proxy in front of the backend, not from the backend itself
  if (!isJson && (res.status === 502 || res.status === 504)) {
    throw new Error(
      import.meta.env.DEV
        ? 'SentinalZero backend is not running (start it: cd backend && npm run dev)'
        : 'The backend took too long to answer — it may be waking up from sleep. Try again in a minute.',
    )
  }
  if (!isJson && res.status === 404) throw new Error(`API route not found (${path.split('?')[0]}) — the /api proxy is misconfigured`)
  if (!res.ok) throw Object.assign(new Error(body.error ?? `backend responded ${res.status}`), { status: res.status, meta: body.scrapingdog })
  return body
}

export const apiGet = (path) => call(path)

export const apiPost = (path, body) =>
  call(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
