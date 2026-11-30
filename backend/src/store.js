// Tiny file store so state survives restarts (no database needed for a single-team install):
//   data/watch.json      the packages + app profile the background watcher monitors
//   data/alerts.jsonl    append-only, hash-chained alert history
//   data/usage.json      Scrapingdog credits used today per key (keys stored only as a hash)
// Writes are atomic (temp file + rename), so a crash never leaves half a file.
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export class Store {
  constructor(dir = process.env.SZ_DATA_DIR || join(dirname(fileURLToPath(import.meta.url)), '..', 'data')) {
    this.dir = resolve(dir)
    mkdirSync(this.dir, { recursive: true })
  }

  path(name) {
    if (!/^[\w.-]+$/.test(name)) throw new Error('bad store name')
    return join(this.dir, name)
  }

  read(name, fallback) {
    try {
      return JSON.parse(readFileSync(this.path(name), 'utf8'))
    } catch {
      return fallback
    }
  }

  write(name, data) {
    const file = this.path(name)
    const tmp = `${file}.${process.pid}.tmp`
    writeFileSync(tmp, JSON.stringify(data, null, 2))
    renameSync(tmp, file)
  }

  lines(name) {
    const file = this.path(name)
    if (!existsSync(file)) return []
    return readFileSync(file, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => {
        try {
          return JSON.parse(l)
        } catch {
          return { corrupt: l }
        }
      })
  }

  append(name, obj) {
    appendFileSync(this.path(name), JSON.stringify(obj) + '\n')
  }
}

/* In-memory store with the same interface, for tests */
export class MemoryStore {
  constructor() {
    this.files = new Map()
  }
  read(name, fallback) {
    return this.files.has(name) ? structuredClone(this.files.get(name)) : fallback
  }
  write(name, data) {
    this.files.set(name, structuredClone(data))
  }
  lines(name) {
    return (this.files.get(name) ?? []).map((l) => JSON.parse(l))
  }
  append(name, obj) {
    this.files.set(name, [...(this.files.get(name) ?? []), JSON.stringify(obj)])
  }
}
