// Minimal npm-style semver: enough to answer "which version would `npm install` pick for this range today?"
// Supports: exact, ^, ~, x/* wildcards, >, >=, <, <=, =, hyphen ranges (1.2.3 - 2.0.0), "a || b", and AND (space-separated).
// Pre-release versions are only matched by ranges that name a pre-release, like npm.

const RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/

export function parse(v) {
  const m = RE.exec(String(v ?? '').trim())
  if (!m) return null
  return { major: +m[1], minor: +m[2], patch: +m[3], pre: m[4] ? m[4].split('.') : [] }
}

export function compare(a, b) {
  const x = typeof a === 'string' ? parse(a) : a
  const y = typeof b === 'string' ? parse(b) : b
  for (const k of ['major', 'minor', 'patch']) if (x[k] !== y[k]) return x[k] - y[k]
  if (!x.pre.length && !y.pre.length) return 0
  if (!x.pre.length) return 1 // 1.0.0 > 1.0.0-beta
  if (!y.pre.length) return -1
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i]
    const q = y.pre[i]
    if (p === undefined) return -1
    if (q === undefined) return 1
    const pn = /^\d+$/.test(p)
    const qn = /^\d+$/.test(q)
    if (pn && qn && +p !== +q) return +p - +q
    if (pn !== qn) return pn ? -1 : 1
    if (p !== q) return p < q ? -1 : 1
  }
  return 0
}

// "1.2" / "1.x" / "*" -> { major, minor, patch } with null for wildcards
function partial(s) {
  const m = /^v?(\d+|[xX*])(?:\.(\d+|[xX*]))?(?:\.(\d+|[xX*]))?(?:-([0-9A-Za-z.-]+))?$/.exec(s)
  if (!m) return null
  const n = (x) => (x === undefined || /[xX*]/.test(x) ? null : +x)
  return { major: n(m[1]), minor: n(m[2]), patch: n(m[3]), pre: m[4] ? m[4].split('.') : [] }
}

const v3 = (p, pre = []) => ({ major: p.major ?? 0, minor: p.minor ?? 0, patch: p.patch ?? 0, pre })

// one comparator -> list of [op, version] tests
function comparators(token) {
  const m = /^(\^|~>?|>=|<=|>|<|=)?\s*(.+)$/.exec(token)
  if (!m) return null
  const op = m[1] ?? ''
  const p = partial(m[2])
  if (!p) return null
  if (p.major === null) return [] // "*" matches anything
  const lo = v3(p, p.pre)
  if (op === '^') {
    let hi
    if (p.major > 0 || p.minor === null) hi = { major: p.major + 1, minor: 0, patch: 0, pre: [] }
    else if (p.minor > 0 || p.patch === null) hi = { major: 0, minor: p.minor + 1, patch: 0, pre: [] }
    else hi = { major: 0, minor: 0, patch: p.patch + 1, pre: [] }
    return [['>=', lo], ['<', hi]]
  }
  if (op === '~' || op === '~>') {
    const hi = p.minor === null ? { major: p.major + 1, minor: 0, patch: 0, pre: [] } : { major: p.major, minor: p.minor + 1, patch: 0, pre: [] }
    return [['>=', lo], ['<', hi]]
  }
  if (op === '' || op === '=') {
    if (p.minor === null) return [['>=', lo], ['<', { major: p.major + 1, minor: 0, patch: 0, pre: [] }]]
    if (p.patch === null) return [['>=', lo], ['<', { major: p.major, minor: p.minor + 1, patch: 0, pre: [] }]]
    return [['=', lo]]
  }
  if (op === '>' && (p.minor === null || p.patch === null)) {
    // >1.2 means >=1.3.0
    const next = p.minor === null ? { major: p.major + 1, minor: 0, patch: 0, pre: [] } : { major: p.major, minor: p.minor + 1, patch: 0, pre: [] }
    return [['>=', next]]
  }
  if (op === '<=' && (p.minor === null || p.patch === null)) {
    const next = p.minor === null ? { major: p.major + 1, minor: 0, patch: 0, pre: [] } : { major: p.major, minor: p.minor + 1, patch: 0, pre: [] }
    return [['<', next]]
  }
  return [[op, lo]]
}

// range string -> array of AND-sets (OR between sets); null if it isn't a semver range (git url, tag, file:)
export function parseRange(range) {
  const r = String(range ?? '').trim()
  if (r === '' || r === '*' || r === 'latest' || r === 'x') return [[]]
  const sets = []
  for (const part of r.split('||')) {
    const s = part.trim().replace(/(>=|<=|>|<|=|\^|~>?)\s+/g, '$1') // ">= 1.2" -> ">=1.2"
    const hyphen = /^(\S+)\s+-\s+(\S+)$/.exec(s)
    if (hyphen) {
      const a = partial(hyphen[1])
      const b = partial(hyphen[2])
      if (!a || !b) return null
      const tests = [['>=', v3(a)]]
      if (b.minor === null) tests.push(['<', { major: b.major + 1, minor: 0, patch: 0, pre: [] }])
      else if (b.patch === null) tests.push(['<', { major: b.major, minor: b.minor + 1, patch: 0, pre: [] }])
      else tests.push(['<=', v3(b)])
      sets.push(tests)
      continue
    }
    const tests = []
    for (const tok of s.split(/\s+/).filter(Boolean)) {
      const c = comparators(tok)
      if (!c) return null
      tests.push(...c)
    }
    sets.push(tests)
  }
  return sets
}

const OPS = {
  '=': (c) => c === 0,
  '>': (c) => c > 0,
  '>=': (c) => c >= 0,
  '<': (c) => c < 0,
  '<=': (c) => c <= 0,
}

export function satisfies(version, range) {
  const v = parse(version)
  const sets = typeof range === 'string' ? parseRange(range) : range
  if (!v || !sets) return false
  return sets.some((tests) => {
    if (!tests.every(([op, b]) => OPS[op](compare(v, b)))) return false
    if (!v.pre.length) return true
    // a pre-release only matches if a comparator in this set names a pre-release of the same x.y.z
    return tests.some(([, b]) => b.pre.length && b.major === v.major && b.minor === v.minor && b.patch === v.patch)
  })
}

// Highest version in `versions` that satisfies `range` (what npm installs, ignoring dist-tags)
export function maxSatisfying(versions, range) {
  const sets = parseRange(range)
  if (!sets) return null
  let best = null
  for (const v of versions) if (satisfies(v, sets) && (!best || compare(v, best) > 0)) best = v
  return best
}

export const isExact = (v) => Boolean(parse(v))

// Loose comparison for any ecosystem's version strings ("3.2", "2.17.1", "5.2.20.RELEASE", "1.0.0rc1",
// "v0.17.0", "41"): numeric parts compared as numbers, then a pre-release suffix (a/b/rc/alpha/beta/dev/
// pre/snapshot) sorts before the plain release. Returns null when either side has no leading number.
const PRE = /^[-._]?(a|b|c|rc|alpha|beta|pre|preview|dev|snapshot|m)\d*/i
export function looseCompare(a, b) {
  const split = (v) => {
    const m = /^v?(\d+(?:\.\d+)*)(.*)$/i.exec(String(v ?? '').trim())
    return m ? { nums: m[1].split('.').map(Number), rest: m[2] } : null
  }
  const x = split(a)
  const y = split(b)
  if (!x || !y) return null
  for (let i = 0; i < Math.max(x.nums.length, y.nums.length); i++) {
    const d = (x.nums[i] ?? 0) - (y.nums[i] ?? 0)
    if (d) return d
  }
  const xp = PRE.test(x.rest)
  const yp = PRE.test(y.rest)
  if (xp !== yp) return xp ? -1 : 1
  return x.rest === y.rest ? 0 : x.rest < y.rest ? -1 : 1
}

// Highest of a list of version strings (loose comparison), ignoring empties
export function maxVersion(list) {
  let best = null
  for (const v of list) if (v && (best == null || (looseCompare(v, best) ?? 0) > 0)) best = v
  return best
}
