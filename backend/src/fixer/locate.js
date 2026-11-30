// Finds the code a vulnerability can reach: files that import the vulnerable package, and the lines
// that use the vulnerable functions/options (names from the advisory database or the advisory text).
// Returns small regions (a few lines of context) — only these are ever shown to the AI or edited.
import { extname } from 'node:path'
import { importName } from '../devguide.js'
import { ECOSYSTEM_OF_EXT } from './discover.js'

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const CONTEXT = 8
const MAX_REGION_LINES = 70
const MAX_REGIONS = 6

export function importPattern(r) {
  const n = esc(importName(r))
  switch (r.ecosystem) {
    case 'npm':
      return new RegExp(`(require\\(\\s*|from\\s+|import\\s*\\(\\s*|import\\s+)['"]${n}(/[^'"]*)?['"]`)
    case 'pypi':
      return new RegExp(`^\\s*(import|from)\\s+${n}(\\.|\\s|$)`)
    case 'go':
      return new RegExp(`"${n}(/[^"]*)?"`)
    case 'maven':
      return new RegExp(`^\\s*import\\s+(static\\s+)?${n}\\.`)
    case 'cargo':
      return new RegExp(`\\b${n}::`)
    default:
      return null
  }
}

// The names the code uses for the package after importing it:
//   const _ = require('lodash') -> _ ; import jwt from 'jsonwebtoken' -> jwt ; import { merge as m } -> m
//   import yaml / import yaml as y / from yaml import load -> yaml / y / load ; Go: last path part or alias
export function importAliases(line, r) {
  const out = []
  if (r.ecosystem === 'npm') {
    let m
    if ((m = /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*require\(/.exec(line))) out.push(m[1])
    if ((m = /(?:const|let|var)\s*\{([^}]*)\}\s*=\s*require\(/.exec(line))) out.push(...m[1].split(',').map((s) => s.split(':').pop().trim()))
    if ((m = /import\s+([A-Za-z_$][\w$]*)\s*(?:,|\s+from)/.exec(line))) out.push(m[1])
    if ((m = /import\s+\*\s+as\s+([A-Za-z_$][\w$]*)/.exec(line))) out.push(m[1])
    if ((m = /import\s*(?:[A-Za-z_$][\w$]*\s*,\s*)?\{([^}]*)\}/.exec(line))) out.push(...m[1].split(',').map((s) => s.split(/\s+as\s+/).pop().trim()))
  } else if (r.ecosystem === 'pypi') {
    let m
    if ((m = /^\s*import\s+([\w.]+)(?:\s+as\s+(\w+))?/.exec(line))) out.push(m[2] ?? m[1].split('.')[0])
    if ((m = /^\s*from\s+[\w.]+\s+import\s+(.+)$/.exec(line))) out.push(...m[1].replace(/[()]/g, '').split(',').map((s) => s.split(/\s+as\s+/).pop().trim()))
  } else if (r.ecosystem === 'go') {
    const m = /(?:^|\s)(\w+)?\s*"([^"]+)"/.exec(line)
    if (m) out.push(m[1] ?? m[2].split('/').pop())
  } else if (r.ecosystem === 'maven') {
    const m = /import\s+(?:static\s+)?[\w.]+\.(\w+)\s*;/.exec(line)
    if (m && m[1] !== '*') out.push(m[1])
  }
  return [...new Set(out.filter((a) => /^[A-Za-z_$][\w$]*$/.test(a) && a !== '*'))]
}

// terms: [{ term, kind }] — function-like terms match calls ("template("), others whole words
function termRegex(t) {
  const name = t.term.split(/[./:]/).filter(Boolean).pop()
  if (!name || name.length < 3) return null
  return t.kind === 'call' ? new RegExp(`\\b${esc(name)}\\s*\\(`) : new RegExp(`\\b${esc(name)}\\b`)
}

export function locate(r, terms, files, readFile) {
  const imp = importPattern(r)
  if (!imp) return { importers: [], regions: [] }
  const regexes = terms.map((t) => ({ ...t, re: termRegex(t) })).filter((t) => t.re)
  const importers = []
  const hits = [] // { file, line (0-based), kind, term }
  for (const file of files) {
    if (ECOSYSTEM_OF_EXT[extname(file).toLowerCase()] !== r.ecosystem) continue
    let text
    try {
      text = readFile(file)
    } catch {
      continue
    }
    const lines = text.split(/\r?\n/)
    const importLines = lines.map((l, i) => (imp.test(l) ? i : -1)).filter((i) => i >= 0)
    if (!importLines.length) continue
    importers.push({ file, lines: importLines.map((i) => i + 1) })
    for (const i of importLines) hits.push({ file, line: i, kind: 'import', term: importName(r) })
    // every place the code calls into the package through the name it imported it as (_.template, jwt.verify)
    const aliases = [...new Set(importLines.flatMap((i) => importAliases(lines[i], r)))]
    const callRe = aliases.length ? new RegExp(`(^|[^\\w$.])(${aliases.map(esc).join('|')})(\\.[A-Za-z_$][\\w$]*\\s*\\(|\\s*\\()`) : null
    lines.forEach((l, i) => {
      if (importLines.includes(i)) return
      for (const t of regexes) if (t.re.test(l)) hits.push({ file, line: i, kind: 'use', term: t.term })
      const m = callRe && callRe.exec(l)
      if (m) hits.push({ file, line: i, kind: 'call', term: `${m[2]}${m[3].replace(/\s*\($/, '')}` })
    })
  }
  return { importers, regions: toRegions(hits, files, readFile) }
}

// Merge nearby hits per file into regions with context; usage regions first
function toRegions(hits, _files, readFile) {
  const byFile = new Map()
  for (const h of hits) {
    if (!byFile.has(h.file)) byFile.set(h.file, [])
    byFile.get(h.file).push(h)
  }
  const regions = []
  for (const [file, hs] of byFile) {
    const total = readFile(file).split(/\r?\n/).length
    hs.sort((a, b) => a.line - b.line)
    let cur = null
    for (const h of hs) {
      const start = Math.max(0, h.line - CONTEXT)
      const end = Math.min(total - 1, h.line + CONTEXT)
      if (cur && start <= cur.end + 1 && end - cur.start < MAX_REGION_LINES) {
        cur.end = Math.max(cur.end, end)
        cur.hits.push(h)
      } else {
        if (cur) regions.push(cur)
        cur = { file, start, end, hits: [h] }
      }
    }
    if (cur) regions.push(cur)
  }
  // regions that use the vulnerable functions first, then other calls into the package, then imports only
  const rank = (g) => (g.hits.some((h) => h.kind === 'use') ? 0 : g.hits.some((h) => h.kind === 'call') ? 1 : 2)
  regions.sort((a, b) => rank(a) - rank(b))
  return regions.slice(0, MAX_REGIONS).map((g) => ({
    ...g,
    start: g.start + 1,
    end: g.end + 1,
    terms: [...new Set(g.hits.filter((h) => h.kind !== 'import').map((h) => h.term))],
    usesVulnerable: g.hits.some((h) => h.kind === 'use'),
    callsPackage: g.hits.some((h) => h.kind === 'call' || h.kind === 'use'),
  }))
}
