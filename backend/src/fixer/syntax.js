// Syntax check for an edited file, without running it: `node --check` (JavaScript) and
// `python -m py_compile` (Python) only parse/compile. The check runs on a temp copy, never on the project.
// Returns { ok, error } — or { ok: null } when no checker applies / is installed.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, extname, join } from 'node:path'

const CHECKERS = {
  '.js': ['node', ['--check']],
  '.cjs': ['node', ['--check']],
  '.mjs': ['node', ['--check']],
  '.py': [process.platform === 'win32' ? 'python' : 'python3', ['-m', 'py_compile']],
}

function check(file, text) {
  const c = CHECKERS[extname(file).toLowerCase()]
  if (!c) return { ok: null }
  const dir = mkdtempSync(join(tmpdir(), 'sz-check-'))
  const tmp = join(dir, basename(file))
  try {
    writeFileSync(tmp, text)
    execFileSync(c[0], [...c[1], tmp], { stdio: ['ignore', 'pipe', 'pipe'], timeout: 15_000, env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot } })
    return { ok: true }
  } catch (e) {
    if (e.code === 'ENOENT') return { ok: null } // checker not installed
    const msg = String(e.stderr ?? e.message).split('\n').find((l) => /Error|error/.test(l)) ?? 'syntax error'
    return { ok: false, error: msg.replace(tmp, basename(file)).trim().slice(0, 200) }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

// An edit is only rejected if the original parsed and the edited version doesn't
// (some files can't be checked standalone, e.g. ESM-only syntax in a .js file of a CommonJS project).
export function syntaxRegression(file, before, after) {
  const b = check(file, before)
  if (b.ok !== true) return null
  const a = check(file, after)
  return a.ok === false ? a.error : null
}
