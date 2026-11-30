// Calls to our own backend (/api/*, proxied to ../backend in development).

async function call(path, init) {
  let res
  try {
    res = await fetch(path, init)
  } catch {
    throw new Error('SentinalZero backend is unreachable')
  }
  const isJson = res.headers.get('content-type')?.includes('application/json')
  const body = isJson ? await res.json().catch(() => ({})) : {}
  // Vite's dev proxy answers 502 (plain text) when nothing is listening on the backend port
  if (!isJson && (res.status === 502 || res.status === 504))
    throw new Error('SentinalZero backend is not running (start it: cd backend && npm run dev)')
  if (!res.ok) throw Object.assign(new Error(body.error ?? `backend responded ${res.status}`), { status: res.status, meta: body.scrapingdog })
  return body
}

export const apiGet = (path) => call(path)

export const apiPost = (path, body) =>
  call(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
