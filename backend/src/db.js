// Accounts, login tokens and CLI fix reports.
//   - DATABASE_URL set (Postgres on Neon): durable — survives redeploys. Talks to Neon's HTTP SQL endpoint
//     with plain fetch, so the backend still has zero npm dependencies.
//   - not set: JSON files in backend/data (fine for local development; wiped on a Render redeploy).
// Only hashes of passwords (scrypt) and tokens (SHA-256) are stored.
import { randomUUID } from 'node:crypto'

const now = () => new Date().toISOString()

/* ---------------- JSON files (local) ---------------- */

export class FileDb {
  constructor(store) {  
    this.store = store
    this.kind = 'files'
  }
  async init() {}
  #all(name) {
    return this.store.read(name, [])
  }
  #save(name, rows) {
    this.store.write(name, rows)
  }

  async createUser({ email, passHash }) {
    const users = this.#all('users.json')
    if (users.some((u) => u.email === email)) return null
    const u = { id: randomUUID(), email, passHash, createdAt: now() }
    this.#save('users.json', [...users, u])
    return u
  }
  async userByEmail(email) {
    return this.#all('users.json').find((u) => u.email === email) ?? null
  }
  // a user who logs in through Clerk (id = clerk_<user id>); keeps the email up to date
  async upsertExternalUser({ id, email }) {
    const users = this.#all('users.json')
    const u = users.find((x) => x.id === id)
    if (u) {
      if (email && u.email !== email) {
        u.email = email
        this.#save('users.json', users)
      }
      return u
    }
    const row = { id, email, passHash: null, createdAt: now() }
    this.#save('users.json', [...users, row])
    return row
  }
  async userById(id) {
    return this.#all('users.json').find((u) => u.id === id) ?? null
  }

  async addToken(t) {
    const row = { id: randomUUID(), createdAt: now(), lastUsedAt: null, ...t }
    this.#save('tokens.json', [...this.#all('tokens.json').filter((x) => !x.expiresAt || x.expiresAt > now()), row])
    return row
  }
  async tokenByHash(hash) {
    const t = this.#all('tokens.json').find((x) => x.hash === hash)
    return t && (!t.expiresAt || t.expiresAt > now()) ? t : null
  }
  async touchToken(id) {
    const rows = this.#all('tokens.json')
    const t = rows.find((x) => x.id === id)
    if (t) {
      t.lastUsedAt = now()
      this.#save('tokens.json', rows)
    }
  }
  async removeToken(hash) {
    this.#save('tokens.json', this.#all('tokens.json').filter((x) => x.hash !== hash))
  }
  async tokensOf(userId) {
    return this.#all('tokens.json').filter((x) => x.userId === userId && x.kind === 'cli').map(({ hash, ...t }) => t)
  }
  async removeTokenById(userId, id) {
    this.#save('tokens.json', this.#all('tokens.json').filter((x) => !(x.userId === userId && x.id === id)))
  }

  async addReport(r) {
    const row = { id: randomUUID(), at: now(), ...r }
    const mine = this.#all('reports.json').filter((x) => x.userId === r.userId)
    const others = this.#all('reports.json').filter((x) => x.userId !== r.userId)
    this.#save('reports.json', [row, ...mine.slice(0, 199), ...others])
    return row
  }
  async reportsOf(userId) {
    return this.#all('reports.json')
      .filter((x) => x.userId === userId)
      .map(({ markdown, userId: _, ...meta }) => ({ ...meta, size: markdown.length }))
  }
  async report(userId, id) {
    const r = this.#all('reports.json').find((x) => x.userId === userId && x.id === id)
    if (!r) return null
    const { userId: _, ...rest } = r
    return rest
  }
}

/* ---------------- Postgres on Neon (HTTP) ---------------- */

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS sz_users (id text PRIMARY KEY, email text UNIQUE NOT NULL, pass_hash text NOT NULL, created_at timestamptz NOT NULL DEFAULT now())`,
  `CREATE TABLE IF NOT EXISTS sz_tokens (id text PRIMARY KEY, user_id text NOT NULL REFERENCES sz_users(id) ON DELETE CASCADE, kind text NOT NULL, name text, hash text UNIQUE NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), last_used_at timestamptz, expires_at timestamptz)`,
  `CREATE TABLE IF NOT EXISTS sz_reports (id text PRIMARY KEY, user_id text NOT NULL REFERENCES sz_users(id) ON DELETE CASCADE, at timestamptz NOT NULL DEFAULT now(), project text, mode text, meta text, summary text, markdown text NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS sz_reports_user ON sz_reports (user_id, at DESC)`,
]

const iso = (v) => (v ? new Date(v).toISOString() : null)
const parse = (v, d) => {
  try {
    return v ? JSON.parse(v) : d
  } catch {
    return d
  }
}

export class NeonDb {
  constructor(url, { fetchImpl = fetch } = {}) {
    this.url = url
    this.fetch = fetchImpl
    this.kind = 'postgres'
    const host = new URL(url.replace(/^postgres(ql)?:/, 'https:')).hostname
    // Neon serves SQL over HTTP at api.<region host>/sql (current) and <endpoint host>/sql (older projects)
    this.endpoints = [`https://${host.replace(/^[^.]+\./, 'api.')}/sql`, `https://${host}/sql`]
  }

  async q(query, params = []) {
    let last
    for (const ep of this.endpoints) {
      try {
        const res = await this.fetch(ep, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Neon-Connection-String': this.url, 'Neon-Raw-Text-Output': 'true', 'Neon-Array-Mode': 'false' },
          body: JSON.stringify({ query, params }),
          signal: AbortSignal.timeout(15_000),
        })
        const j = await res.json().catch(() => ({}))
        if (!res.ok) throw Object.assign(new Error(`database: ${j.message ?? res.status}`), { sql: res.status < 500 && res.status !== 404 })
        if (ep !== this.endpoints[0]) this.endpoints = [ep] // remember the one that works
        return j.rows ?? []
      } catch (e) {
        last = e
        if (e.sql) throw e // a real SQL error: the other endpoint won't help
      }
    }
    throw last
  }

  async init() {
    for (const s of SCHEMA) await this.q(s)
  }

  #user = (r) => r && { id: r.id, email: r.email, passHash: r.pass_hash, createdAt: iso(r.created_at) }
  #token = (r) => r && { id: r.id, userId: r.user_id, kind: r.kind, name: r.name, hash: r.hash, createdAt: iso(r.created_at), lastUsedAt: iso(r.last_used_at), expiresAt: iso(r.expires_at) }

  async createUser({ email, passHash }) {
    const rows = await this.q('INSERT INTO sz_users (id, email, pass_hash) VALUES ($1, $2, $3) ON CONFLICT (email) DO NOTHING RETURNING *', [randomUUID(), email, passHash])
    return this.#user(rows[0]) ?? null
  }
  async userByEmail(email) {
    return this.#user((await this.q('SELECT * FROM sz_users WHERE email = $1', [email]))[0]) ?? null
  }
  async upsertExternalUser({ id, email }) {
    const rows = await this.q(
      `INSERT INTO sz_users (id, email, pass_hash) VALUES ($1, $2, '!external') ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email RETURNING *`,
      [id, email],
    )
    return this.#user(rows[0])
  }
  async userById(id) {
    return this.#user((await this.q('SELECT * FROM sz_users WHERE id = $1', [id]))[0]) ?? null
  }

  async addToken({ userId, kind, name, hash, expiresAt }) {
    await this.q('DELETE FROM sz_tokens WHERE expires_at < now()')
    const rows = await this.q('INSERT INTO sz_tokens (id, user_id, kind, name, hash, expires_at) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *', [randomUUID(), userId, kind, name ?? null, hash, expiresAt ?? null])
    return this.#token(rows[0])
  }
  async tokenByHash(hash) {
    return this.#token((await this.q('SELECT * FROM sz_tokens WHERE hash = $1 AND (expires_at IS NULL OR expires_at > now())', [hash]))[0]) ?? null
  }
  async touchToken(id) {
    await this.q('UPDATE sz_tokens SET last_used_at = now() WHERE id = $1', [id])
  }
  async removeToken(hash) {
    await this.q('DELETE FROM sz_tokens WHERE hash = $1', [hash])
  }
  async tokensOf(userId) {
    return (await this.q(`SELECT * FROM sz_tokens WHERE user_id = $1 AND kind = 'cli' ORDER BY created_at DESC`, [userId])).map((r) => {
      const { hash, ...t } = this.#token(r)
      return t
    })
  }
  async removeTokenById(userId, id) {
    await this.q('DELETE FROM sz_tokens WHERE user_id = $1 AND id = $2', [userId, id])
  }

  async addReport({ userId, project, mode, meta, summary, markdown }) {
    const rows = await this.q('INSERT INTO sz_reports (id, user_id, project, mode, meta, summary, markdown) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id, at', [
      randomUUID(),
      userId,
      project,
      mode,
      JSON.stringify(meta ?? {}),
      JSON.stringify(summary ?? {}),
      markdown,
    ])
    // keep the newest 200 per user
    await this.q('DELETE FROM sz_reports WHERE user_id = $1 AND id NOT IN (SELECT id FROM sz_reports WHERE user_id = $1 ORDER BY at DESC LIMIT 200)', [userId])
    return { id: rows[0].id, at: iso(rows[0].at) }
  }
  async reportsOf(userId) {
    const rows = await this.q('SELECT id, at, project, mode, meta, summary, length(markdown) AS size FROM sz_reports WHERE user_id = $1 ORDER BY at DESC LIMIT 200', [userId])
    return rows.map((r) => ({ id: r.id, at: iso(r.at), project: r.project, mode: r.mode, meta: parse(r.meta, {}), summary: parse(r.summary, {}), size: Number(r.size) }))
  }
  async report(userId, id) {
    const r = (await this.q('SELECT * FROM sz_reports WHERE user_id = $1 AND id = $2', [userId, id]))[0]
    return r ? { id: r.id, at: iso(r.at), project: r.project, mode: r.mode, meta: parse(r.meta, {}), summary: parse(r.summary, {}), markdown: r.markdown } : null
  }
}

export const openDb = (store, env = process.env) => (env.DATABASE_URL ? new NeonDb(env.DATABASE_URL.trim()) : new FileDb(store))
