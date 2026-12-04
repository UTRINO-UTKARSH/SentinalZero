// Everything one account owns: its watch list, watcher and alert history. Nothing is shared between
// accounts. Files are named by a hash of the user id, so an id can never become a path.
import { createHash } from 'node:crypto'
import { AlertLog } from './alerts.js'
import { Watcher } from './watcher.js'

const REGISTRY = 'watchers.json'

export function scopedStore(store, userId) {
  const prefix = `u${createHash('sha256').update(String(userId)).digest('hex').slice(0, 32)}-`
  return {
    read: (name, fallback) => store.read(prefix + name, fallback),
    write: (name, data) => store.write(prefix + name, data),
    lines: (name) => store.lines(prefix + name),
    append: (name, obj) => store.append(prefix + name, obj),
  }
}

// options(userId) -> the Watcher settings that depend on who it is (notify, newsScan…)
export function createSpaces({ store, options, maxWatchers = 200 }) {
  const spaces = new Map()

  function get(userId) {
    if (!userId) throw new Error('a user id is required')
    let space = spaces.get(userId)
    if (!space) {
      const own = scopedStore(store, userId)
      const alertLog = new AlertLog(own)
      space = { store: own, alertLog }
      space.watcher = new Watcher({ ...options(userId, space), store: own, alertLog })
      spaces.set(userId, space)
    }
    return space
  }

  return {
    get,
    // remember who has a watch list, so their schedule resumes after a restart
    register(userId) {
      const ids = store.read(REGISTRY, [])
      if (!ids.includes(userId)) {
        if (ids.length >= maxWatchers) throw Object.assign(new Error('Background monitoring is full on this server'), { status: 503 })
        store.write(REGISTRY, [...ids, userId])
      }
      get(userId).watcher.start()
    },
    startAll() {
      const ids = store.read(REGISTRY, [])
      for (const id of ids) get(id).watcher.start()
      return ids.length
    },
  }
}
