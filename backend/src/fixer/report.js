// The Markdown report of a `sentinalzero fix` run: what changed, why, and what is left for a human.
import { redactDiff } from './redact.js'

const fence = (lang, body) => ['```' + lang, body, '```'].join('\n')

export function fixReport(run) {
  const L = []
  const s = run.summary
  L.push(`# SentinalZero fix report — ${run.project}`)
  L.push('')
  const pi = run.projectInfo ?? {}
  L.push(`- **Date:** ${run.at}`)
  if (pi.subdir || pi.branch || pi.commit) L.push(`- **Where:** ${[pi.subdir ? `folder \`${pi.subdir}\`` : null, pi.branch ? `branch \`${pi.branch}\`` : null, pi.commit ? `commit \`${pi.commit}\`` : null].filter(Boolean).join(' · ')}`)
  if (run.cliVersion) L.push(`- **SentinalZero CLI:** v${run.cliVersion}`)
  L.push(`- **Mode:** ${run.mode === 'applied' ? 'changes applied (backups in `' + run.backupDir + '`)' : run.mode === 'dry-run' ? 'dry run — nothing was written' : run.mode}`)
  L.push(`- **Scanned:** ${s.packages} packages from ${run.manifests.length} dependency file(s), ${s.sourceFiles} source files`)
  L.push(`- **AI models:** ${run.models.length ? run.models.join(' → ') : 'not used'}${run.modelCalls ? ` · calls: ${Object.entries(run.modelCalls).map(([m, c]) => `${m} ${c.ok} ok${c.failed ? ` / ${c.failed} failed` : ''}`).join(', ')}` : ''}`)
  L.push('')
  L.push('## Summary')
  L.push('')
  L.push('| | Count |', '|---|---|')
  L.push(`| Vulnerable packages | ${s.vulnerable} |`)
  L.push(`| Vulnerabilities | ${s.vulns} (${s.critical} critical, ${s.high} high${s.malware ? `, ${s.malware} malware` : ''}${s.kev ? `, ${s.kev} exploited in the wild` : ''}) |`)
  L.push(`| Dependency files changed | ${run.depChanges.filter((c) => c.applied !== false).length} |`)
  L.push(`| Code regions analysed | ${run.regions.length} |`)
  L.push(`| Code changes made | ${run.codeChanges.filter((c) => c.applied !== false).length} file(s), ${run.codeChanges.reduce((n, c) => n + c.edits.length, 0)} edit(s) |`)
  L.push(`| Needs your review | ${run.regions.filter((r) => r.verdict === 'review').length} region(s), ${run.manual.length} package(s) |`)

  if (run.findings.length) {
    L.push('', '## Vulnerable packages', '')
    L.push('| Priority | Package | Installed → safe | Issues | Used in your code |', '|---|---|---|---|---|')
    for (const f of run.findings) {
      const r = f.result
      L.push(`| ${r.priority} | ${r.name}${r.direct === false ? ` (via ${r.via ?? '?'})` : ''} | ${r.version} → ${r.analysis?.safeVersion ?? (r.vulns.some((v) => v.malicious) ? 'remove' : 'no fix')} | ${r.vulns.map((v) => v.id).slice(0, 3).join(', ')}${r.vulns.length > 3 ? ` +${r.vulns.length - 3}` : ''} | ${f.importers.length ? f.importers.map((i) => `\`${i.file}\``).slice(0, 3).join(', ') : 'not imported directly'} |`)
    }
  }

  if (run.depChanges.length) {
    L.push('', '## Dependency changes', '')
    for (const c of run.depChanges) {
      L.push(`### \`${c.file}\`${c.applied === false ? ' (not applied)' : ''}`, '', c.description, '', fence('diff', redactDiff(c.diff)), '')
    }
  }

  if (run.codeChanges.length) {
    L.push('', '## Code changes', '')
    for (const c of run.codeChanges) {
      L.push(`### \`${c.file}\`${c.applied === false ? ' (not applied)' : ''}`, '')
      for (const e of c.edits) L.push(`- Lines ${e.start}–${e.end} · **${e.pkg}** (${e.ids.join(', ')}): ${e.why || 'targeted fix'}`)
      L.push('', fence('diff', redactDiff(c.diff)), '')
    }
  }

  const safe = run.regions.filter((r) => r.verdict === 'safe')
  if (safe.length) {
    L.push('', '## Checked — no code change needed', '')
    for (const r of safe) L.push(`- \`${r.file}:${r.start}-${r.end}\` (${r.pkg}): ${r.reason}`)
  }

  const review = run.regions.filter((r) => r.verdict === 'review' || r.rejected?.length || r.error)
  if (review.length || run.manual.length || run.unfixable.length) {
    L.push('', '## Needs your review', '')
    for (const r of review) {
      L.push(`- \`${r.file}:${r.start}-${r.end}\` (${r.pkg}): ${r.error ? `AI analysis failed — ${r.error}` : r.reason || 'see the code'}`)
      for (const x of r.rejected ?? []) L.push(`  - Rejected AI edit (lines ${x.start}–${x.end}): ${x.why}`)
    }
    for (const m of run.manual) L.push(`- **${m.pkg}** (${m.ecosystem}): couldn't edit its dependency file automatically — ${m.how ?? `move to ${m.to}`}`)
    for (const u of run.unfixable) L.push(`- **${u.pkg}@${u.version}**: ${u.reason}`)
  }

  L.push('', '## Next steps', '')
  run.followUp.forEach((x, i) => L.push(`${i + 1}. \`${x.split('   #')[0].split('  #')[0].trim()}\`${x.includes('#') ? ` — ${x.split('#').slice(1).join('#').trim()}` : ''}`))
  L.push('', '---', '_SentinalZero only changed the files and lines listed above. Code changes were limited to the regions where a vulnerable package is used; every change was validated and approved before writing. Review the diffs and run your tests before committing._')
  return L.join('\n')
}
