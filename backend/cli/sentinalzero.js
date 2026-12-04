#!/usr/bin/env node
// SentinalZero CLI — run it inside any project.
//
//   sentinalzero                     interactive session in the current folder (scan, fix, explain, ask…)
//   sentinalzero scan  [dir]         test every dependency, print what is vulnerable
//   sentinalzero fix   [dir]         fix vulnerable dependencies + only the code that uses them, write a report
//   sentinalzero explain <package>   what's wrong with one package, where your code uses it, how to fix it
//   sentinalzero ask "<question>"    ask about this project's dependencies in plain English (AI)
//   sentinalzero login               log in with your SentinalZero account (opens the browser)
//   sentinalzero login --groq        also use your own Groq key for AI (optional)
//   sentinalzero whoami / config     who you're logged in as / all settings
//   sentinalzero logout              log out (--all also removes your Groq key)
//
// fix options: --dry-run · --yes · --no-ai · --max-ai N · --no-upload · --allow-dirty
// global:      --env-file PATH (load keys from a file; the project's own .env is never read)
//
// Safety: reads your files, never runs them, never installs packages. Code edits are limited to the
// lines that use a vulnerable package, validated, shown as a diff and approved before writing.

import { existsSync, readFileSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import { aiMode, askProject, explainPackage, fixProject, lastReport, makeChain, scanProject, uploadReport } from './commands.js'
import { spawn } from 'node:child_process'
import { hostname } from 'node:os'
import { applyConfig, clearConfig, CONFIG_FILE, DEFAULT_BACKEND, mask, readConfig, writeConfig } from './config.js'
import { findProjectRoot, projectInfo, CLI_VERSION } from './project.js'
import { ask, askHidden, bold, closePrompt, cyan, dim, green, red, say, yellow } from './ui.js'

const argv = process.argv.slice(2)
const flag = (n) => argv.includes(`--${n}`)
const opt = (n, d) => {
  const i = argv.indexOf(`--${n}`)
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d
}
const valued = new Set(['--max-ai', '--env-file'].flatMap((o) => (argv.includes(o) ? [argv[argv.indexOf(o) + 1]] : [])))
const positional = argv.filter((a) => !a.startsWith('--') && !valued.has(a))
const cmd = positional[0]

// keys: environment > --env-file > ~/.sentinalzero/config.json
if (opt('env-file')) {
  try {
    process.loadEnvFile(resolve(opt('env-file')))
  } catch (e) {
    say(red(`Can't read --env-file: ${e.message}`))
    process.exit(2)
  }
}
applyConfig()

const help = () => say(readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(1, 19).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'))
const fixOpts = (words = argv) => ({
  dryRun: words.includes('--dry-run'),
  yes: words.includes('--yes'),
  noAi: words.includes('--no-ai'),
  allowDirty: words.includes('--allow-dirty'),
  upload: words.includes('--upload'),
  noUpload: words.includes('--no-upload'),
  maxAi: Number(opt('max-ai', 16)),
})
const dirArg = (i = 1) => (positional[i] ? resolve(positional[i]) : findProjectRoot(resolve('.')))
const mustExist = (dir) => {
  if (!existsSync(dir)) {
    say(red(`No such folder: ${dir}`))
    process.exit(2)
  }
  return dir
}

const backendUrl = () => (process.env.SZ_BACKEND_URL || DEFAULT_BACKEND).replace(/\/$/, '')

async function api(path, { method = 'GET', body, token } = {}) {
  const res = await fetch(backendUrl() + path, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(90_000),
  })
  const j = await res.json().catch(() => ({}))
  if (!res.ok) throw Object.assign(new Error(j.error ?? `server answered ${res.status}`), { status: res.status })
  return j
}

// open a URL in the default browser (best effort; the URL is also printed)
function openBrowser(url) {
  if (!/^https?:\/\/[\w.:/?=&%-]+$/.test(url)) return
  const [cmd, args] = process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]]
  try {
    spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref()
  } catch {
    /* printed anyway */
  }
}

// `sentinalzero login`: device flow, like `gh auth login`
async function login() {
  const cfg = readConfig()
  if (flag('groq')) return loginGroq(cfg)

  say(bold('SentinalZero login') + dim(` · ${backendUrl()}`))
  say(dim('(the server may take up to a minute to wake up the first time)'))
  let start
  try {
    start = await api('/api/auth/device/start', { method: 'POST', body: { name: hostname() } })
  } catch (e) {
    return say(red(`Can't reach SentinalZero: ${e.message}`))
  }
  say('')
  say(`1. Open: ${cyan(start.verifyUrl)}`)
  say(`2. Log in (or sign up) and check the code matches: ${bold(start.userCode)}`)
  say('3. Click Approve.')
  say('')
  openBrowser(start.verifyUrl)
  say(dim('Waiting for you to approve in the browser… (Ctrl+C to cancel)'))
  const until = Date.now() + start.expiresIn * 1000
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, start.interval * 1000))
    let r
    try {
      r = await api('/api/auth/device/poll', { method: 'POST', body: { deviceCode: start.deviceCode } })
    } catch {
      continue // network blip: keep waiting
    }
    if (r.status === 'pending') continue
    if (r.status === 'approved') {
      Object.assign(cfg, { accountToken: r.token, email: r.email })
      if (process.env.SZ_BACKEND_URL && process.env.SZ_BACKEND_URL !== DEFAULT_BACKEND) cfg.backendUrl = backendUrl()
      writeConfig(cfg)
      process.env.SZ_USER_TOKEN = r.token
      say(green(`✓ Logged in as ${r.email}`))
      say(dim('Your fix reports will now appear in your dashboard, and AI works without a Groq key.'))
      say(dim('Optional: `sentinalzero login --groq` to use your own Groq key first (faster, code goes straight to Groq).'))
      return
    }
    return say(red(r.status === 'denied' ? 'Login was denied in the browser.' : 'The code expired. Run sentinalzero login again.'))
  }
  say(red('Timed out. Run sentinalzero login again.'))
}

async function loginGroq(cfg) {
  say(bold('Your own Groq key') + dim(' — optional; free at console.groq.com/keys. Used first, your account is the backup.'))
  const key = await askHidden(`Groq API key [${mask(cfg.groqKey)}] (Enter to keep, "-" to remove): `)
  if (key === '-') delete cfg.groqKey
  else if (key) cfg.groqKey = key
  writeConfig(cfg)
  say(green('Saved.'))
  if (cfg.groqKey) {
    process.env.GROQ_API_KEY = cfg.groqKey
    try {
      const models = await makeChain().chain()
      say(models.length ? green(`AI ready via ${aiMode()}: ${models.join(' → ')}`) : yellow('Saved, but no model answered — check the key.'))
    } catch (e) {
      say(red(`AI check failed: ${e.message}`))
    }
  }
}

async function logout() {
  const cfg = readConfig()
  if (cfg.accountToken) {
    try {
      await api('/api/auth/logout', { method: 'POST', body: {}, token: cfg.accountToken })
    } catch {
      /* offline: still forget it locally */
    }
  }
  if (flag('all')) {
    clearConfig()
    return say(green('Logged out and removed all saved settings.'))
  }
  delete cfg.accountToken
  delete cfg.email
  writeConfig(cfg)
  say(green('Logged out.') + (cfg.groqKey ? dim(' (your Groq key is still saved — logout --all removes it)') : ''))
}

async function whoami() {
  const cfg = readConfig()
  if (!process.env.SZ_USER_TOKEN) return say(yellow('Not logged in — run sentinalzero login'))
  try {
    const { user } = await api('/api/auth/me', { token: process.env.SZ_USER_TOKEN })
    say(user ? green(`Logged in as ${user.email}`) + dim(` · ${backendUrl()}`) : yellow('Your login expired or was revoked — run sentinalzero login'))
  } catch (e) {
    say(yellow(`Saved login: ${cfg.email ?? '?'} (couldn't check: ${e.message})`))
  }
}

function showConfig() {
  const cfg = readConfig()
  say(bold('SentinalZero settings') + dim(` (${CONFIG_FILE})`))
  say(`  Groq key:        ${process.env.GROQ_API_KEY ? green(mask(process.env.GROQ_API_KEY)) : yellow('not set — run sentinalzero login')}${process.env.GROQ_API_KEY && !cfg.groqKey ? dim(' (from environment)') : ''}`)
  say(`  Account:         ${cfg.email && process.env.SZ_USER_TOKEN ? green(cfg.email) : yellow('not logged in — run sentinalzero login')}`)
  say(`  Server:          ${backendUrl()}`)
  if (process.env.SZ_API_TOKEN) say(yellow('  SZ_API_TOKEN is set but the CLI no longer uses it: run sentinalzero login'))
  say(`  CLI version:     ${CLI_VERSION}`)
  say(`  Models:          ${process.env.SZ_FIX_MODELS ?? 'openai/gpt-oss-120b + 4 fallbacks (default)'}`)
  say(`  AI comes from:   ${aiMode() ?? yellow('nowhere yet — AI is off (scan and version fixes still work)')}`)
}

/* ---------------- interactive session ---------------- */

const SESSION_HELP = `${bold('Commands')}
  ${cyan('scan')}                 test every dependency again
  ${cyan('fix')}                  fix vulnerable dependencies + affected code (asks before each change)
  ${cyan('fix --dry-run')}        preview the fixes, change nothing
  ${cyan('fix --no-ai')}          dependency versions only
  ${cyan('explain <package>')}    what's wrong with a package, where you use it, how to fix it
  ${cyan('report')}               show where the last report is
  ${cyan('upload')}               send the last report to the dashboard
  ${cyan('config')} · ${cyan('login')} · ${cyan('whoami')}  settings and account
  ${cyan('help')} · ${cyan('exit')}
  …or just type a question, e.g. ${dim('"is anything here actually exploitable?"')} or ${dim('"what should I fix first?"')}`

async function session(root) {
  say(bold('SentinalZero') + dim(` · ${root}`))
  say(dim(aiMode() ? `AI: ${aiMode()}` : 'AI off — run `login` to turn on code fixes and questions'))
  let state = await scanProject(root)
  say('')
  say(dim('Type help for commands, or ask a question. exit to leave.'))
  for (;;) {
    let line
    try {
      const raw = await ask(bold(cyan('sentinalzero › ')))
      if (raw == null) break // input ended
      line = raw.trim()
    } catch {
      break // input closed (Ctrl+C / Ctrl+D)
    }
    if (!line) continue
    const [word, ...rest] = line.split(/\s+/)
    const w = word.toLowerCase()
    try {
      if (w === 'exit' || w === 'quit') break
      else if (w === 'help' || w === '?') say(SESSION_HELP)
      else if (w === 'scan') state = await scanProject(root)
      else if (w === 'fix') {
        if (!state) continue
        await fixProject(state, { ...fixOpts(rest), maxAi: 16 })
        say(dim('Re-scanning to show what is left…'))
        state = await scanProject(root, { quiet: true })
      } else if (w === 'explain') {
        if (!rest[0]) say(yellow('Usage: explain <package>'))
        else if (state) await explainPackage(state, rest[0])
      } else if (w === 'report') {
        const r = lastReport(root)
        say(r ? `Last report: ${r.file}` : dim('No report yet — run fix or fix --dry-run.'))
      } else if (w === 'upload') {
        const r = lastReport(root)
        if (!r) say(dim('No report yet — run fix first.'))
        else {
          const pi = projectInfo(root)
          await uploadReport({ project: pi.name, mode: /changes applied/.test(r.markdown) ? 'applied' : 'dry-run', markdown: r.markdown, summary: state?.summary ?? {}, meta: { branch: pi.branch, commit: pi.commit, subdir: pi.subdir, cliVersion: CLI_VERSION } })
        }
      } else if (w === 'config') showConfig()
      else if (w === 'login') {
        await login()
        applyConfig()
      } else if (state) await askProject(state, line)
      else say(dim('No dependency files here — nothing to answer about. Type exit to leave.'))
    } catch (e) {
      say(red(`Error: ${e.message}`))
    }
  }
  closePrompt()
}

/* ---------------- dispatch ---------------- */

try {
  if (flag('help') || cmd === 'help') help()
  else if (flag('version') || cmd === 'version') say(CLI_VERSION)
  else if (!cmd) {
    // --interactive also accepts piped input, for scripting and testing
    if (process.stdin.isTTY || flag('interactive')) await session(mustExist(findProjectRoot(resolve('.'))))
    else help()
  } else if (cmd === 'login') await login()
  else if (cmd === 'logout') await logout()
  else if (cmd === 'whoami') await whoami()
  else if (cmd === 'config') showConfig()
  else if (cmd === 'scan') {
    const state = await scanProject(mustExist(dirArg()))
    process.exitCode = state?.vulnerable.some((r) => r.priority >= 70) ? 1 : 0
  } else if (cmd === 'fix') {
    const state = await scanProject(mustExist(dirArg()))
    if (state) await fixProject(state, fixOpts())
  } else if (cmd === 'explain') {
    if (!positional[1]) say(yellow('Usage: sentinalzero explain <package>'))
    else {
      const state = await scanProject(mustExist(findProjectRoot(resolve('.'))), { quiet: true })
      if (state) await explainPackage(state, positional[1])
    }
  } else if (cmd === 'ask') {
    const q = positional.slice(1).join(' ')
    if (!q) say(yellow('Usage: sentinalzero ask "what should I fix first?"'))
    else {
      const state = await scanProject(mustExist(findProjectRoot(resolve('.'))), { quiet: true })
      if (state) await askProject(state, q)
    }
  } else {
    say(red(`Unknown command "${cmd}".`))
    help()
    process.exitCode = 2
  }
} finally {
  closePrompt()
}
