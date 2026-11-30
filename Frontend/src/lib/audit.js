// Hash-chained audit log: each entry's hash covers the previous entry's hash,
// so editing any past record breaks every hash after it.
async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export async function buildChain(events) {
  const chain = []
  let prev = '0'.repeat(64)
  for (const e of events) {
    const hash = await sha256(prev + JSON.stringify(e))
    chain.push({ ...e, prev, hash })
    prev = hash
  }
  return chain
}
