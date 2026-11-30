#!/usr/bin/env node
// SentinalZero scans itself: every lockfile in this repo goes through the same package test the
// dashboard uses (OSV + registry signals + EPSS/KEV). Exit code 1 on malware, actively exploited
// vulnerabilities, critical issues or high-severity registry signals, so CI fails on them.
//
//   npm run selfscan                      # scans ../package-lock.json and ../Frontend/package-lock.json
//   npm run selfscan -- path/to/lockfile  # scan other files
//   npm run selfscan -- --json            # machine-readable output
import { readFileSync, existsSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseManifest } from '../src/lockfiles.js'
import { runScan } from '../src/scan.js'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const args = process.argv.slice(2)
const asJson = args.includes('--json')
const files = args.filter((a) => !a.startsWith('--'))
const targets = files.length ? files.map((f) => resolve(f)) : ['package-lock.json', 'Frontend/package-lock.json', 'backend/package-lock.json', '.github/workflows/ci.yml'].map((f) => join(root, f)).filter(existsSync)

let failed = false
const report = []
for (const file of targets) {
  const { packages, warnings, format } = parseManifest(file, readFileSync(file, 'utf8'))
  const scan = await runScan(packages, { signalLimit: Number(process.env.SCAN_SIGNAL_LIMIT ?? 150) })
  const s = scan.summary
  const blocking = scan.results.filter(
    (r) => r.vulns.some((v) => v.malicious || v.kev || v.severity === 'critical') || r.signals.some((x) => x.severity === 'high' && !x.upcoming && x.id !== 'very-new-release'),
  )
  if (blocking.length) failed = true
  report.push({ file: relative(root, file), format, summary: s, blocking: blocking.map((r) => `${r.name}@${r.version ?? r.ref ?? "?"}`), warnings: [...warnings, ...scan.warnings] })
  if (asJson) continue

  console.log(`\n${relative(root, file)}  (${format})`)
  console.log(`  ${s.total} packages (${s.direct} direct, ${s.indirect} indirect) · ${s.vulnerable} vulnerable · ${s.malware} malware · ${s.kev} exploited (KEV) · ${s.suspicious} suspicious`)
  for (const r of scan.results.filter((x) => x.priority >= 40).slice(0, 25)) {
    const top = r.vulns[0]
    const sig = r.signals.find((x) => x.severity !== 'low')
    const what = top ? `${top.malicious ? 'MALWARE' : top.severity.toUpperCase()} ${top.id}${top.kev ? ' [KEV]' : ''}${top.fixed ? ` → fix ${top.fixed}` : ''}` : sig ? `${sig.severity.toUpperCase()} signal: ${sig.title}` : ''
    console.log(`  [${String(r.priority).padStart(3)}] ${r.name}@${r.version ?? r.ref ?? "?"}${r.direct === false ? ' (indirect)' : ''}  ${what}`)
  }
  for (const w of [...warnings, ...scan.warnings]) console.log(`  note: ${w}`)
}
if (asJson) console.log(JSON.stringify(report, null, 2))
else console.log(failed ? '\n✗ Blocking issues found (malware, exploited, critical, or high registry signals).' : '\n✓ No blocking issues.')
process.exit(failed ? 1 : 0)
