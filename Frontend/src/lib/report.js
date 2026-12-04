// Turns a package-test result into the numbers, groupings and exports the Reports portal shows.
import { apiPost } from './backend'
import { money } from './format'

export const SEVERITY_ORDER = ['critical', 'high', 'medium', 'low', 'unknown']
export const SEVERITY_LABEL = { critical: 'Critical', high: 'High', medium: 'Medium', low: 'Low', unknown: 'Not rated' }
export const ECOSYSTEM_NAME = { npm: 'npm', pypi: 'PyPI', go: 'Go', cargo: 'Rust', maven: 'Maven', actions: 'GitHub Actions' }

export function buildReport(scan) {
  const results = scan?.results ?? []
  const affected = results.filter((r) => r.vulns?.length).sort((a, b) => b.priority - a.priority)
  const issues = affected.flatMap((r) => r.vulns.map((v) => ({ r, v })))

  const severity = Object.fromEntries(SEVERITY_ORDER.map((s) => [s, 0]))
  for (const { v } of issues) severity[v.severity in severity ? v.severity : 'unknown']++

  const categories = new Map()
  for (const { v } of issues) {
    const seen = new Set()
    for (const f of v.flaws ?? []) {
      if (seen.has(f.category)) continue
      seen.add(f.category)
      categories.set(f.category, (categories.get(f.category) ?? 0) + 1)
    }
    if (!(v.flaws ?? []).length) categories.set('Not classified', (categories.get('Not classified') ?? 0) + 1)
  }

  const exposure = {
    // each package counted once: dev-only first, then indirect, then direct
    dev: affected.filter((r) => r.dev).length,
    indirect: affected.filter((r) => r.direct === false && !r.dev).length,
    direct: affected.filter((r) => r.direct !== false && !r.dev).length,
  }
  const ecosystems = new Map()
  for (const r of affected) ecosystems.set(r.ecosystem, (ecosystems.get(r.ecosystem) ?? 0) + 1)

  const malwarePkgs = affected.filter((r) => r.vulns.some((v) => v.malicious))
  const fix = {
    upgrade: affected.filter((r) => r.analysis?.safeVersion && r.analysis.fixesAll).length,
    partial: affected.filter((r) => r.analysis?.safeVersion && !r.analysis.fixesAll).length,
    none: affected.filter((r) => !r.analysis?.safeVersion).length,
  }
  const fixableIssues = issues.filter(({ v }) => v.fixed || v.malicious).length
  const top = affected[0]

  return {
    results,
    affected,
    issues,
    severity,
    categories: [...categories.entries()].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value),
    exposure,
    ecosystems: [...ecosystems.entries()].map(([k, value]) => ({ label: ECOSYSTEM_NAME[k] ?? k, value })).sort((a, b) => b.value - a.value),
    fix,
    exploited: issues.filter(({ v }) => v.kev || v.malicious).length,
    malwarePkgs,
    fixCoverage: issues.length ? Math.round((fixableIssues / issues.length) * 100) : 100,
    riskScore: top?.priority ?? 0,
    stale: affected.some((r) => !r.analysis), // tested before the analytics existed: re-run for the full view
  }
}

export const riskLabel = (score) => (score >= 85 ? 'critical' : score >= 60 ? 'high' : score >= 30 ? 'medium' : score > 0 ? 'low' : 'none')

/* ---------- AI analysis (Groq via our backend) ---------- */

export function aiReport(report, ws) {
  return apiPost('/api/ai/report', {
    appName: ws.appName,
    handles: ws.profile?.handles ?? [],
    total: report.results.length,
    vulnerable: report.affected.length,
    packages: report.affected.slice(0, 12).map((r) => ({
      name: r.name,
      version: r.version,
      direct: r.direct,
      dev: r.dev,
      via: r.via,
      priority: r.priority,
      issues: r.vulns.length,
      critical: r.vulns.filter((v) => v.severity === 'critical').length,
      kev: r.vulns.some((v) => v.kev),
      malware: r.vulns.some((v) => v.malicious),
      flaws: (r.analysis?.flaws ?? []).slice(0, 3).map((f) => f.name),
      safeVersion: r.analysis?.safeVersion ?? null,
    })),
  })
}

/* ---------- exports ---------- */

export function reportMarkdown(report, ws, scan, ai) {
  const L = []
  const sev = report.severity
  L.push(`# Security report: ${ws.appName}`)
  L.push(`Tested ${new Date(scan.at).toUTCString()} by SentinalZero · ${report.results.length} packages`)
  L.push('')
  L.push('## Summary')
  L.push(`- Risk score: **${report.riskScore}/100** (${riskLabel(report.riskScore)})`)
  L.push(`- Vulnerable packages: **${report.affected.length}** of ${report.results.length} (${report.exposure.direct} direct, ${report.exposure.indirect} indirect, ${report.exposure.dev} dev)`)
  L.push(`- Issues: ${report.issues.length} — ${SEVERITY_ORDER.map((s) => `${SEVERITY_LABEL[s]} ${sev[s]}`).join(', ')}`)
  L.push(`- Exploited in the wild (malware + CISA KEV): **${report.exploited}**${scan?.summary?.kevUnknown ? ' (INCOMPLETE: CISA KEV was unreachable)' : ''}`)
  L.push(`- Issues fixable by upgrading: ${report.fixCoverage}%`)
  if (scan.summary?.moneyAtRisk) L.push(`- Estimated money at risk: ${money(scan.summary.moneyAtRisk.low, scan.summary.moneyAtRisk.currency)} – ${money(scan.summary.moneyAtRisk.high, scan.summary.moneyAtRisk.currency)}`)
  if (ai?.summary || ai?.headline) {
    L.push('', '## AI analysis (Groq)', ai.headline ? `**${ai.headline}**` : '', ai.summary ?? '')
    for (const a of ai.actions ?? []) L.push(`1. **${a.package}** — ${a.action}`)
  }
  L.push('', '## Fix plan', '', '| Priority | Package | Installed | Safe version | Issues | How |', '|---|---|---|---|---|---|')
  for (const r of report.affected) {
    const a = r.analysis
    L.push(`| ${r.priority} | ${r.name}${r.direct === false ? ` (via ${r.via ?? 'dependency'})` : ''} | ${r.version} | ${a?.safeVersion ?? (r.vulns.some((v) => v.malicious) ? 'remove' : 'no fix yet')} | ${r.vulns.length} | ${a?.remedy?.command ? `\`${a.remedy.command}\`` : (a?.remedy?.title ?? '')} |`)
  }
  L.push('', '## Findings by package')
  for (const r of report.affected) {
    L.push('', `### ${r.name}@${r.version} (${ECOSYSTEM_NAME[r.ecosystem] ?? r.ecosystem}, priority ${r.priority})`)
    if (r.analysis?.flaws?.length) L.push(`Flaw types: ${r.analysis.flaws.map((f) => `${f.name} (${f.id}) ×${f.count}`).join(', ')}`)
    const d = r.analysis?.dev
    if (d) {
      if (d.incident) L.push('', '**Malware — incident steps:**', ...d.incident.map((s, i) => `${i + 1}. ${s}`))
      if (d.chain?.length > 1) L.push('', `Dependency path: your app › ${d.chain.join(' › ')}`)
      if (d.checks?.length) L.push('', '**1. Check**', ...d.checks.map((c) => `- ${c.label}: \`${c.command}\``))
      const rm = r.analysis.remedy
      L.push('', `**2. Fix** — ${rm.title}`)
      if (rm.command) L.push(`\`${rm.command}\``)
      if (rm.snippet) L.push('```', rm.snippet, '```')
      if (d.upgrade) L.push(d.upgrade.note)
      if (d.verify) L.push('', `**3. Verify** — \`${d.verify.command}\``)
      if (d.links?.length) L.push('', d.links.map((l) => `[${l.label}](${l.url})`).join(' · '))
      L.push('')
    }
    for (const v of r.vulns) {
      L.push(`- **${v.id}** ${v.malicious ? '[MALWARE] ' : ''}${v.kev ? '[KEV] ' : ''}${SEVERITY_LABEL[v.severity] ?? v.severity}${v.cvss != null ? `, CVSS ${v.cvss}` : ''} — ${v.title}`)
      L.push(`  - Affected: ${v.affectedRange ?? 'see advisory'} · fixed in ${v.fixed ?? (v.malicious ? 'remove this version' : 'no fix yet')}`)
      if (v.patches?.length) L.push(`  - Patch: ${v.patches.join(' , ')}`)
      if (v.code?.length) L.push(`  - Affected code: ${v.code.map((c) => `${c.module} (${c.symbols.join(', ')})`).join('; ')}`)
      L.push(`  - ${v.url}`)
    }
  }
  return L.join('\n')
}

export function download(name, text, type = 'text/markdown') {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const a = Object.assign(document.createElement('a'), { href: url, download: name })
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

// ⑤ AI developer brief for one advisory (the server fetches the advisory text itself)
export function aiVuln(v, r) {
  return apiPost('/api/ai/vuln', { id: v.id, name: r.name, version: r.version, ecosystem: r.ecosystem })
}
