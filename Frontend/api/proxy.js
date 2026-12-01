// Vercel Function: forwards every /api/* request to the SentinalZero backend and adds the API token on the
// server side, so the token never reaches the browser. (On Render, server.js does the same job.)
//
// Vercel → Project → Settings → Environment Variables:
//   SZ_BACKEND_URL = https://sentinalzero-s71i.onrender.com
//   SZ_API_TOKEN   = <same value as on the backend>
// (No VITE_ prefix, so Vite never puts them into the browser bundle.)

const MAX_BODY = 4 * 1024 * 1024 // Vercel accepts request bodies up to 4.5 MB

async function forward(request) {
  const backend = (process.env.SZ_BACKEND_URL || '').replace(/\/$/, '')
  const token = process.env.SZ_API_TOKEN || ''
  if (!backend || !token) return json(500, { error: 'Server is missing SZ_BACKEND_URL or SZ_API_TOKEN (Vercel → Settings → Environment Variables)' })

  const url = new URL(request.url)
  // same-origin only: other websites can't use this proxy (and the token it adds).
  // Compare with the host the browser used (x-forwarded-host): inside Vercel, request.url can carry the
  // deployment's internal hostname instead of the public domain.
  const origin = request.headers.get('origin')
  if (origin) {
    const host = (request.headers.get('x-forwarded-host') || request.headers.get('host') || url.host).split(',')[0].trim()
    let originHost = null
    try {
      originHost = new URL(origin).host
    } catch {
      /* "null" or garbage origin */
    }
    if (originHost !== host) return json(403, { error: 'Cross-origin requests are not allowed' })
  }

  // vercel.json rewrites /api/<path> to /api/proxy?__path=<path> (Vercel's file routing alone only matches one level)
  const sub = url.searchParams.get('__path')
  url.searchParams.delete('__path')
  const path = sub != null ? `/api/${sub}` : url.pathname
  if (!/^\/api(\/[\w.-]+)*$/.test(path) || path.includes('..')) return json(400, { error: 'Bad path' })

  const headers = { Accept: 'application/json', 'X-SZ-Token': token }
  const type = request.headers.get('content-type')
  if (type) headers['Content-Type'] = type
  // the signed-in user's Clerk session token (verified by the backend) and their email, for display
  const authz = request.headers.get('authorization') ?? ''
  if (/^Bearer ey[\w-]+\.ey[\w-]+\.[\w-]+$/.test(authz)) headers.Authorization = authz
  const email = request.headers.get('x-sz-email') ?? ''
  if (/^[^\s@]{1,64}@[^\s@]{1,190}$/.test(email)) headers['X-SZ-Email'] = email
  // the real visitor, so the backend's per-client rate limit isn't shared by everyone
  const client = (request.headers.get('x-forwarded-for') ?? '').split(',')[0].trim()
  if (client) headers['X-Forwarded-For'] = client

  let body
  if (request.method === 'POST') {
    body = await request.arrayBuffer()
    if (body.byteLength > MAX_BODY) return json(413, { error: 'Request too large (max 4 MB on this host)' })
  }

  try {
    const r = await fetch(backend + path + url.search, { method: request.method, headers, body, redirect: 'manual', signal: AbortSignal.timeout(55_000) })
    const out = new Headers({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
    for (const h of ['content-type', 'retry-after']) if (r.headers.get(h)) out.set(h, r.headers.get(h))
    return new Response(await r.arrayBuffer(), { status: r.status, headers: out })
  } catch (e) {
    // the free Render plan sleeps when idle; the first call can take ~a minute
    return json(502, { error: `Backend unreachable (${e.name === 'TimeoutError' ? 'timed out — it may be waking up, try again in a moment' : 'network error'})` })
  }
}

function json(status, body) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } })
}

export const GET = forward
export const POST = forward
