// The CLI's commands, as functions shared by one-shot use (`sentinalzero fix`) and the interactive session.
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { explainVuln, searchKind } from '../src/ai.js'
import { DEFAULT_FIX_MODELS, GroqChain } from '../src/groq.js'
import { FallbackChain, RemoteChain } from '../src/fixer/remote.js'
import { CLI_VERSION, projectInfo } from './project.js'
import { parseManifest } from '../src/lockfiles.js'
import { runScan } from '../src/scan.js'
import { applyEdits, fixRegion } from '../src/fixer/codefix.js'
import { unifiedDiff } from '../src/fixer/diff.js'
import { discover } from '../src/fixer/discover.js'
import { locate } from '../src/fixer/locate.js'
import { followUp, planManifestFixes } from '../src/fixer/manifests.js'
import { fixReport } from '../src/fixer/report.js'
import { syntaxRegression } from '../src/fixer/syntax.js'
import { ASK_SYSTEM } from '../src/fixer/prompts.js'
import { ask, bold, colourDiff, dim, green, red, say, tty, yellow } from './ui.js'

// AI for the CLI, in order:
//   1. the developer's own Groq key  (direct to Groq: fastest, code never touches our server)
//   2. the SentinalZero backend       (dashboard URL + token: the owner's key, only for the CLI's jobs)
//   3. none                            (scan and dependency-version fixes still work)
// If the own key fails (bad key, quota, outage), the backend answers instead.
let notedFallback = false
export function makeChain() {
  const own = new GroqChain({
    apiKey: process.env.GROQ_API_KEY,
    models: (process.env.SZ_FIX_MODELS || DEFAULT_FIX_MODELS.join(',')).split(','),
    maxPromptTokens: Number(process.env.SZ_FIX_PROMPT_TOKENS ?? 3000),
    maxOutputTokens: Number(process.env.SZ_FIX_OUTPUT_TOKENS ?? 1500),
    primaryWaitMs: Number(process.env.SZ_FIX_PRIMARY_WAIT_MS ?? 25_000),
    log: {},
  })
  const backend = new RemoteChain({
    url: process.env.SZ_BACKEND_URL,
    token: process.env.SZ_USER_TOKEN,
    onWake: () => say(dim('  (waking up the SentinalZero backend — the first request can take up to a minute…)')),
  })
  return new FallbackChain(own, backend, {
    onFallback: (e) => {
      if (notedFallback) return
      notedFallback = true
      say(yellow(`  Your Groq key failed (${e.message}); using the SentinalZero backend instead.`))
    },
  })
}

// One line describing where AI comes from, for banners and `config`
export function aiMode() {
  const backend = process.env.SZ_BACKEND_URL && process.env.SZ_USER_TOKEN
  if (process.env.GROQ_API_KEY) return `your Groq key (openai/gpt-oss-120b + fallbacks)${backend ? ', your SentinalZero account as backup' : ''}`
  if (backend) return `the SentinalZero backend (${process.env.SZ_BACKEND_URL.replace(/^https?:\/\//, '')})`
  return null
}

/* ---------------- scan ---------------- */

// -> { root, found, all, sourcesOf, scan, vulnerable, summary } or null when there is nothing to scan
export async function scanProject(root, { quiet = false } = {}) {
  const readFile = (rel) => readFileSync(join(root, rel), 'utf8')
  const found = discover(root)
  if (!found.manifests.length) {
    say(yellow('No dependency files here (package.json, package-lock.json, requirements.txt, go.mod, pom.xml, Cargo.lock…).'))
    return null
  }
  if (!quiet) say(dim(`Dependency files: ${found.manifests.join(', ')} · ${found.sources.length} source files`))
  const sourcesOf = new Map()
  const all = []
  for (const m of found.manifests) {
    try {
      const parsed = parseManifest(m, readFile(m))
      for (const w of parsed.warnings) say(yellow(`  ${m}: ${w}`))
      for (const p of parsed.packages) {
        const k = `${p.ecosystem}:${p.name}@${p.version ?? p.range ?? ''}`
        if (!sourcesOf.has(k)) {
          sourcesOf.set(k, [])
          all.push(p)
        }
        sourcesOf.get(k).push(m)
      }
    } catch (e) {
      say(yellow(`  skipped ${m}: ${e.message}`))
    }
  }
  say(dim(`Testing ${all.length} packages against OSV, npm/PyPI, EPSS and CISA KEV…`))
  const scan = await runScan(all, { onProgress: (m) => tty && process.stdout.write(dim(`  ${m}`.padEnd(70)) + '\r') })
  if (tty) process.stdout.write('\x1b[2K')
  for (const w of scan.warnings) say(yellow(`! ${w}`))
  const vulnerable = scan.results.filter((r) => r.vulns.length)
  const vulnsAll = vulnerable.flatMap((r) => r.vulns)
  const summary = {
    packages: scan.results.length,
    sourceFiles: found.sources.length,
    vulnerable: vulnerable.length,
    vulns: vulnsAll.length,
    critical: vulnsAll.filter((v) => v.severity === 'critical').length,
    high: vulnsAll.filter((v) => v.severity === 'high').length,
    malware: vulnerable.filter((r) => r.vulns.some((v) => v.malicious)).length,
    kev: vulnsAll.filter((v) => v.kev).length,
  }
  for (const r of quiet ? [] : vulnerable) {
    const mal = r.vulns.some((v) => v.malicious)
    const tag = mal ? red('MALWARE') : r.vulns.some((v) => v.kev) ? red('EXPLOITED') : r.priority >= 70 ? red('HIGH') : r.priority >= 40 ? yellow('MED') : dim('LOW')
    say(`  [${String(r.priority).padStart(3)}] ${tag} ${bold(`${r.name}@${r.version}`)}${r.direct === false ? dim(` via ${r.via ?? '?'}`) : ''} — ${r.vulns.length} issue(s) → ${r.analysis?.safeVersion ? green(r.analysis.safeVersion) : yellow(mal ? 'remove' : 'no fix')}`)
  }
  say(`${vulnerable.length ? red(`${vulnerable.length} vulnerable`) : green('No vulnerable packages')} of ${scan.results.length} · ${summary.critical} critical · ${summary.high} high${summary.kev ? ` · ${summary.kev} exploited in the wild` : ''}${summary.malware ? red(` · ${summary.malware} malware`) : ''}`)
  return { root, readFile, found, all, sourcesOf, scan, vulnerable, summary }
}

/* ---------------- fix ---------------- */

// opts: { dryRun, yes, noAi, maxAi, allowDirty, upload }
export async function fixProject(state, opts = {}) {
  const { root, readFile, found, sourcesOf, vulnerable, summary } = state
  if (!vulnerable.length) {
    say(green('Nothing to fix.'))
    return null
  }
  const dryRun = Boolean(opts.dryRun)
  const interactive = !dryRun && !opts.yes && process.stdin.isTTY
  if (!dryRun && !opts.yes && !process.stdin.isTTY) say(yellow('Not a terminal and no --yes: running as a dry run.'))
  const write = !dryRun && (opts.yes || interactive)

  if (write && !opts.allowDirty) {
    try {
      const dirty = execFileSync('git', ['status', '--porcelain', '--', '.', ':!.sentinalzero'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
      if (dirty) {
        say(red('This project has uncommitted changes. Commit or stash them first (so every SentinalZero change is easy to review and undo), or use --allow-dirty.'))
        return null
      }
    } catch {
      /* not a git repo / git missing: backups still protect the files */
    }
  }

  const chain = makeChain()
  const useAI = !opts.noAi && chain.configured
  if (!opts.noAi && !chain.configured) say(yellow('AI is off (no Groq key and no backend login): fixing dependency versions only. Run `sentinalzero login` to turn on code analysis.'))
  let aiBudget = Number(opts.maxAi ?? 16)
  const models = useAI ? await chain.chain() : []
  if (useAI) say(dim(`AI: ${aiMode()} · models: ${models.join(' → ') || '?'}`))

  // where each vulnerable package is used
  const findings = vulnerable.map((r) => {
    const key = `${r.ecosystem}:${r.name}@${r.requestedVersion ?? ''}`
    const sources = sourcesOf.get(`${key}${r.range ?? ''}`) ?? sourcesOf.get(key) ?? [...sourcesOf.entries()].filter(([k]) => k.startsWith(`${r.ecosystem}:${r.name}@`)).flatMap(([, v]) => v)
    return { result: r, sources, importers: [], regions: [] }
  })
  // AI budget: checking real code comes first. Reading advisories (to learn which functions to look for)
  // gets at most ~1/3 of the calls: one per package, and only for packages the code actually calls.
  let briefBudget = Math.floor(aiBudget / 3)
  const briefs = new Map()
  const SEV = { critical: 0, high: 1, medium: 2, low: 3, unknown: 4 }
  for (const f of findings) {
    const r = f.result
    const terms = (r.analysis?.code ?? []).flatMap((c) => c.symbols.map((s) => ({ term: s, kind: 'call' })))
    const first = locate(r, terms, found.sources, readFile)
    f.importers = first.importers
    f.regions = first.regions
    const worst = r.vulns.filter((x) => !x.malicious).sort((a, b) => (SEV[a.severity] ?? 4) - (SEV[b.severity] ?? 4))[0]
    if (useAI && worst && briefBudget > 0 && first.regions.some((g) => g.callsPackage)) {
      briefBudget--
      aiBudget--
      try {
        const b = await explainVuln(chain, { id: worst.id, name: r.name, version: r.version, ecosystem: r.ecosystem })
        briefs.set(worst.id, b)
        for (const ch of b.checks) terms.push({ term: ch.search, kind: searchKind(ch.search, ch.what).kind })
        f.regions = locate(r, terms, found.sources, readFile).regions // re-run with the advisory's function names
      } catch (e) {
        say(dim(`  (advisory ${worst.id}: ${e.message})`))
      }
    }
    if (f.importers.length) {
      const calls = f.regions.filter((g) => g.callsPackage).length
      say(`  ${bold(r.name)} is imported in ${f.importers.length} file(s)${calls ? `, called in ${calls} place(s)` : dim(' but never called')}${f.regions.some((g) => g.usesVulnerable) ? red(' — matches the advisory') : ''}`)
    }
  }

  // dependency fixes (no AI)
  const installed = new Map()
  for (const p of state.all) if (p.ecosystem === 'npm' && p.version) installed.set(p.name, new Set([...(installed.get(p.name) ?? []), p.version]))
  const { changes: depPlan, manual } = planManifestFixes(findings, found.allManifests, readFile, installed)
  const unfixable = findings
    .filter((f) => !f.result.analysis?.safeVersion)
    .map((f) => ({ pkg: f.result.name, version: f.result.version, reason: f.result.vulns.some((v) => v.malicious) ? 'malicious release with no clean version — remove it' : 'no patched release exists yet — reduce exposure or replace the package' }))

  // code fixes (AI, affected regions only)
  const regionResults = []
  const codeEdits = new Map()
  if (useAI) {
    for (const f of findings) {
      for (const g of f.regions.filter((x) => x.callsPackage || x.usesVulnerable || f.result.analysis?.dev?.upgrade?.breaking)) {
        if (aiBudget <= 0) {
          regionResults.push({ ...g, pkg: f.result.name, verdict: 'review', reason: 'AI call limit reached (--max-ai)' })
          continue
        }
        aiBudget--
        say(dim(`  analysing ${g.file}:${g.start}-${g.end} for ${f.result.name}…`))
        try {
          const out = await fixRegion(chain, { result: f.result, region: g, fileText: readFile(g.file), briefs })
          regionResults.push({ file: g.file, start: g.start, end: g.end, pkg: f.result.name, verdict: out.verdict, reason: out.reason, rejected: out.rejected, model: out.model })
          const tag = out.verdict === 'fix' ? red('fix') : out.verdict === 'safe' ? green('safe') : yellow('review')
          say(`    → ${tag} ${dim(`(${out.model}${out.fallbacks?.length ? `, after ${out.fallbacks.length} fallback(s)` : ''})`)} ${out.reason}`)
          for (const x of out.rejected) say(yellow(`      rejected AI edit ${x.start}-${x.end}: ${x.why}`))
          if (out.edits.length) {
            const list = codeEdits.get(g.file) ?? []
            for (const e of out.edits) if (!list.some((x) => !(e.end < x.start || e.start > x.end))) list.push({ ...e, pkg: f.result.name, ids: f.result.vulns.slice(0, 3).map((v) => v.id) })
            codeEdits.set(g.file, list)
          }
        } catch (e) {
          regionResults.push({ file: g.file, start: g.start, end: g.end, pkg: f.result.name, verdict: 'review', error: e.message })
        }
      }
    }
  }
  const codePlan = []
  for (const [file, edits] of codeEdits) {
    const before = readFile(file)
    const after = applyEdits(before, edits)
    const broken = syntaxRegression(file, before, after)
    if (broken) {
      say(yellow(`  rejected the AI edit to ${file}: it would break the syntax (${broken})`))
      for (const r of regionResults.filter((x) => x.file === file && x.verdict === 'fix')) {
        r.verdict = 'review'
        r.rejected = [...(r.rejected ?? []), { start: r.start, end: r.end, why: `edit failed the syntax check: ${broken}` }]
      }
      continue
    }
    codePlan.push({ file, before, after, edits, kind: 'code' })
  }

  // review + apply
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const backupDir = `.sentinalzero/backups/${stamp}`
  let applyAll = Boolean(opts.yes)
  let quit = false
  for (const ch of [...depPlan, ...codePlan]) {
    ch.diff = unifiedDiff(ch.before, ch.after, ch.file)
    ch.applied = false
    say('')
    say(bold(`${ch.kind === 'dependency' ? 'Dependency' : 'Code'} change: ${ch.file}`))
    if (ch.description) say(dim(ch.description))
    for (const e of ch.edits ?? []) say(dim(`  lines ${e.start}-${e.end} (${e.pkg}): ${e.why}`))
    say(colourDiff(ch.diff))
    if (dryRun || quit) continue
    let ok = applyAll
    if (!ok && interactive) {
      const a = ((await ask(bold('Apply this change? [y]es / [n]o / [a]ll remaining / [q]uit: '))) ?? 'q').trim().toLowerCase() // input ended: stop
      if (a === 'a') applyAll = true
      if (a === 'q') quit = true
      ok = a === 'y' || a === 'a'
    }
    if (!ok) {
      say(yellow('  skipped'))
      continue
    }
    try {
      const abs = join(root, ch.file)
      if (readFileSync(abs, 'utf8') !== ch.before) throw new Error(`${ch.file} changed on disk during the run; skipped`)
      const bak = join(root, backupDir, ch.file)
      mkdirSync(dirname(bak), { recursive: true })
      copyFileSync(abs, bak)
      writeFileSync(abs, ch.after)
      ch.applied = true
      say(green('  ✓ applied'))
    } catch (e) {
      say(red(`  ✗ ${e.message}`))
    }
  }

  // report
  const info = projectInfo(root)
  const run = {
    project: info.name,
    projectInfo: info,
    cliVersion: CLI_VERSION,
    at: new Date().toISOString(),
    mode: dryRun || !write ? 'dry-run' : 'applied',
    backupDir,
    manifests: found.manifests,
    summary,
    models,
    modelCalls: useAI ? chain.stats().calls : null,
    findings,
    depChanges: depPlan,
    codeChanges: codePlan,
    regions: regionResults,
    manual,
    unfixable,
    followUp: followUp(findings),
  }
  const md = fixReport(run)
  const reportFile = join(root, `.sentinalzero/reports/fix-${stamp}.md`)
  mkdirSync(dirname(reportFile), { recursive: true })
  writeFileSync(reportFile, md)
  say('')
  say(bold(`Report: ${reportFile}`))
  ensureIgnored(root)
  const meta = { project: run.project, mode: run.mode, markdown: md, meta: { branch: info.branch, commit: info.commit, subdir: info.subdir, cliVersion: CLI_VERSION }, summary: { ...summary, depChanges: depPlan.filter((c) => c.applied).length, codeChanges: codePlan.filter((c) => c.applied).length, review: regionResults.filter((r) => r.verdict === 'review').length } }
  // logged in -> the report goes to your dashboard automatically (unless --no-upload)
  if (opts.upload || (process.env.SZ_USER_TOKEN && !opts.noUpload)) await uploadReport(meta)
  else if (!process.env.SZ_USER_TOKEN) say(dim('Tip: run `sentinalzero login` and your reports will also appear in your dashboard.'))
  return { reportFile, meta }
}

// .sentinalzero/ holds backups and reports: keep it out of the project's git history
function ensureIgnored(root) {
  const gi = join(root, '.gitignore')
  try {
    const cur = existsSync(gi) ? readFileSync(gi, 'utf8') : ''
    if (!/^\.sentinalzero\/?\s*$/m.test(cur) && existsSync(join(root, '.git'))) say(dim('Tip: add .sentinalzero/ to .gitignore (backups and reports live there).'))
  } catch {
    /* ignore */
  }
}

/* ---------------- upload ---------------- */

export async function uploadReport(meta) {
  const url = process.env.SZ_BACKEND_URL
  const token = process.env.SZ_USER_TOKEN
  if (!url || !token) {
    say(yellow('To send reports to your dashboard, log in first: sentinalzero login'))
    return null
  }
  try {
    say(dim('Sending the report to your dashboard…'))
    const res = await fetch(`${url.replace(/\/$/, '')}/api/fix-reports`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(meta),
      signal: AbortSignal.timeout(90_000),
    })
    const j = await res.json().catch(() => ({}))
    if (res.status === 401) throw new Error('your login expired or was revoked — run sentinalzero login')
    if (!res.ok) throw new Error(j.error ?? `dashboard answered ${res.status}`)
    say(green(`✓ In your dashboard: ${j.url ?? `Reports › Code fixes (id ${j.id})`}`))
    return j.id
  } catch (e) {
    say(red(`Upload failed: ${e.message}`))
    return null
  }
}

// Most recent report in this project (for `report` / `upload` in the interactive session)
export function lastReport(root) {
  const dir = join(root, '.sentinalzero/reports')
  if (!existsSync(dir)) return null
  const f = readdirSync(dir).filter((x) => x.endsWith('.md')).sort().pop()
  return f ? { file: join(dir, f), markdown: readFileSync(join(dir, f), 'utf8') } : null
}

/* ---------------- explain one package ---------------- */

export async function explainPackage(state, name) {
  const r = state.scan.results.find((x) => x.name.toLowerCase() === String(name).toLowerCase())
  if (!r) return say(yellow(`"${name}" isn't in this project's dependencies.`))
  if (!r.vulns.length) return say(green(`${r.name}@${r.version}: no known vulnerabilities.${r.signals?.length ? ` Registry signals: ${r.signals.map((s) => s.title).join('; ')}` : ''}`))
  const a = r.analysis
  const d = a?.dev
  say(bold(`${r.name}@${r.version}`) + dim(` (${r.ecosystem}, ${r.direct === false ? `indirect via ${r.via ?? '?'}` : r.dev ? 'dev' : 'direct'}, priority ${r.priority})`))
  if (d?.chain?.length > 1) say(dim(`  path: your app › ${d.chain.join(' › ')}`))
  for (const v of r.vulns.slice(0, 8)) say(`  ${v.malicious ? red('MALWARE') : v.kev ? red('KEV') : v.severity === 'critical' || v.severity === 'high' ? red(v.severity) : yellow(v.severity)} ${v.id} — ${v.title}${v.fixed ? dim(` (fixed in ${v.fixed})`) : ''}`)
  if (r.vulns.length > 8) say(dim(`  …and ${r.vulns.length - 8} more`))
  if (a?.flaws?.length) say(`  Flaws: ${a.flaws.slice(0, 4).map((f) => `${f.name} ×${f.count}`).join(', ')}`)
  if (d?.incident) {
    say(red('  This version is malware — treat it as an incident:'))
    d.incident.forEach((s, i) => say(`   ${i + 1}. ${s}`))
  }
  say(bold('  Fix: ') + (a?.remedy?.title ?? '—'))
  if (a?.remedy?.command) say(`    ${green(a.remedy.command)}`)
  if (a?.remedy?.snippet) say(dim(a.remedy.snippet.split('\n').map((l) => `    ${l}`).join('\n')))
  if (d?.upgrade) say(`    ${d.upgrade.breaking ? yellow(d.upgrade.note) : dim(d.upgrade.note)}`)
  const used = locate(r, [], state.found.sources, state.readFile)
  say(bold('  Used in: ') + (used.importers.length ? used.importers.map((i) => `${i.file}:${i.lines.join(',')}`).join('  ') : dim('not imported directly by your code')))
  if (d?.verify) say(bold('  Verify: ') + d.verify.command)
}

/* ---------------- ask a question about the project's dependencies ---------------- */


export async function askProject(state, question) {
  const chain = makeChain()
  if (!chain.configured) return say(yellow('Questions need AI: run `sentinalzero login` (your own Groq key, or the SentinalZero backend URL + token).'))
  const facts = state.vulnerable
    .slice(0, 15)
    .map((r) => {
      const used = locate(r, [], state.found.sources, state.readFile).importers.map((i) => i.file)
      return `${r.name}@${r.version} (${r.ecosystem}${r.direct === false ? `, via ${r.via}` : ''}) priority ${r.priority}: ${r.vulns.length} issues [${r.vulns.slice(0, 3).map((v) => `${v.id} ${v.severity}${v.malicious ? ' MALWARE' : ''}${v.kev ? ' KEV' : ''}: ${v.title.slice(0, 80)}`).join('; ')}] safe=${r.analysis?.safeVersion ?? 'none'} used-in=${used.slice(0, 4).join(',') || 'not imported'}`
    })
    .join('\n')
  const user = `Project: ${basename(state.root)}; ${state.summary.packages} packages, ${state.summary.vulnerable} vulnerable.\nFacts:\n${facts || 'no vulnerable packages'}\n\nQuestion: ${question.slice(0, 500)}`
  try {
    const { data, model } = await chain.json({ system: ASK_SYSTEM, user, maxTokens: 700 })
    say(String(data.answer ?? '').trim() || dim('(no answer)'))
    say(dim(`— ${model}`))
  } catch (e) {
    say(red(`AI unavailable: ${e.message}`))
  }
}
