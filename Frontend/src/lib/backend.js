// Calls to our own backend (/api/*, proxied to ../backend in development).
// When someone is signed in with Clerk, their session token is attached so the backend knows who it is
// (used for their CLI fix reports and for approving `sentinalzero login`).

let authFor = null // async () => ({ token, email }) | null — set by <AuthBridge /> once Clerk is ready
export function setAuthSource(fn) {
  authFor = fn
}

async function call(path, init = {}) {
  let res
  try {
    const who = authFor ? await authFor().catch(() => null) : null
    const headers = { ...(init.headers ?? {}) }
    if (who?.token) headers.Authorization = `Bearer ${who.token}`
    if (who?.email) headers['X-SZ-Email'] = who.email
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
