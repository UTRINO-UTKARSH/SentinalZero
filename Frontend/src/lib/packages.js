// Package lists and the package test.
// Files (lockfiles, manifests) are parsed by the backend, which understands npm/yarn/pnpm lockfiles,
// Python, Go, Rust, Maven and GitHub Actions and returns indirect dependencies too.
// The test itself also runs on the backend (/api/scan): OSV + registry signals + EPSS/KEV + fintech risk,
// so your dependency list goes out from one place instead of from your browser to every service.
import { apiPost } from './backend'

const EXACT = /^\d+(\.\d+){0,3}([-.+][\w.]+)?$/

function cleanVersion(v) {
  const s = String(v ?? '').trim().replace(/^[=v\s]+/, '')
  return EXACT.test(s) ? s : null
}

// A pasted list: "chalk@5.6.1", "requests==2.31.0", "lodash 4.17.20", "lodash@^4.17.0", or just "express"
export function parsePackages(text, { ecosystem = 'npm' } = {}) {
  const out = []
  for (let line of text.trim().split(/\r?\n/)) {
    line = line.replace(/#.*/, '').trim()
    if (!line || line.startsWith('-')) continue
    let m
    if ((m = line.match(/^([A-Za-z0-9_.\-[\]]+)\s*(==|>=|<=|~=|>|<)\s*([\w.*+-]+)/))) {
      const exact = m[2] === '=='
      out.push({ name: m[1].replace(/\[.*\]/, '').toLowerCase(), version: exact ? cleanVersion(m[3]) : null, range: exact ? null : `${m[2]}${m[3]}`, ecosystem: 'pypi', direct: true })
    } else if ((m = line.match(/^(@?[^@\s]+)@(\S+)$/))) {
      const version = cleanVersion(m[2])
      out.push({ name: m[1], version, range: version ? null : m[2], ecosystem: 'npm', direct: true })
    } else if ((m = line.match(/^(@?[\w./-]+)(?:\s+(\S+))?$/))) {
      const version = cleanVersion(m[2])
      out.push({ name: m[1], version, range: version || !m[2] ? null : m[2], ecosystem, direct: true })
    }
  }
  return dedupe(out)
}

// Any supported file -> { packages, warnings, format }  (parsed on the backend; nothing in the file is executed)
export function parseFile(fileName, text) {
  return apiPost('/api/manifest', { fileName, text })
}

function dedupe(list) {
  const seen = new Map()
  for (const p of list) seen.set(pkgKey(p), p)
  return [...seen.values()]
}

// name@version: lockfiles can hold the same package at several versions
export const pkgKey = (p) => `${p.ecosystem}:${p.name}@${p.version ?? ''}#${p.range ?? ''}`
// the same key for a test result (its version may have been resolved from a range or "latest")
export const resultKey = (r) => `${r.ecosystem}:${r.name}@${r.requestedVersion ?? ''}#${r.range ?? ''}`

const SEVERITY_RANK = { critical: 0, high: 1, medium: 2, low: 3, unknown: 4 }
export const bySeverity = (a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]

export const ECOSYSTEM_LABEL = { npm: 'npm', pypi: 'PyPI', go: 'Go', cargo: 'Rust', maven: 'Maven', actions: 'GitHub Action' }

// Full package test on the backend
export function runPackageTest(packages, profile) {
  return apiPost('/api/scan', {
    packages: packages.map(({ name, version, range, ecosystem, direct, dev, via, chain, ref }) => ({ name, version, range, ecosystem, direct, dev, via, chain, ref })),
    profile,
  })
}
