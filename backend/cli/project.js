// Where the project is, and which git branch/commit it's on — read from files, no commands are run.
// Running `sentinalzero` from a subfolder (e.g. src/) still finds the project: we walk up to the nearest
// folder with a dependency file, without leaving the git repository.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, dirname, join, relative, sep } from 'node:path'

const MANIFESTS = /^(package(-lock)?\.json|yarn\.lock|pnpm-lock\.yaml|requirements[\w.-]*\.txt|Pipfile(\.lock)?|poetry\.lock|pyproject\.toml|uv\.lock|pom\.xml|go\.mod|Cargo\.(toml|lock))$/

const hasManifest = (dir) => {
  try {
    return readdirSync(dir).some((f) => MANIFESTS.test(f)) || existsSync(join(dir, '.github', 'workflows'))
  } catch {
    return false
  }
}

export function gitRoot(start) {
  let d = start
  for (;;) {
    if (existsSync(join(d, '.git'))) return d
    const up = dirname(d)
    if (up === d) return null
    d = up
  }
}

export function findProjectRoot(start) {
  const top = gitRoot(start)
  let d = start
  for (;;) {
    if (hasManifest(d)) return d
    if (d === top) return start
    const up = dirname(d)
    if (up === d || !top) return start
    d = up
  }
}

// .git may be a folder, or a file "gitdir: …" (worktrees, submodules)
function gitDir(top) {
  const g = join(top, '.git')
  try {
    if (statSync(g).isDirectory()) return g
    const m = /gitdir:\s*(.+)/.exec(readFileSync(g, 'utf8'))
    return m ? join(top, m[1].trim()) : null
  } catch {
    return null
  }
}

export function gitInfo(root) {
  const top = gitRoot(root)
  if (!top) return { top: null, branch: null, commit: null }
  const gd = gitDir(top)
  let branch = null
  let commit = null
  try {
    const head = readFileSync(join(gd, 'HEAD'), 'utf8').trim()
    const ref = /^ref:\s*(.+)$/.exec(head)?.[1]
    if (ref) {
      branch = ref.replace(/^refs\/heads\//, '')
      const loose = join(gd, ...ref.split('/'))
      if (existsSync(loose)) commit = readFileSync(loose, 'utf8').trim()
      else {
        const common = existsSync(join(gd, 'commondir')) ? join(gd, readFileSync(join(gd, 'commondir'), 'utf8').trim()) : gd
        const packed = existsSync(join(common, 'packed-refs')) ? readFileSync(join(common, 'packed-refs'), 'utf8') : ''
        commit = packed.split('\n').find((l) => l.endsWith(` ${ref}`))?.split(' ')[0] ?? null
      }
    } else if (/^[0-9a-f]{40}$/.test(head)) commit = head
  } catch {
    /* not readable: leave unknown */
  }
  return { top, branch, commit: commit && /^[0-9a-f]{40,64}$/.test(commit) ? commit.slice(0, 12) : null }
}

// { name, subdir, branch, commit } for reports
export function projectInfo(root) {
  const g = gitInfo(root)
  const top = g.top ?? root
  const sub = relative(top, root).split(sep).join('/')
  return { name: basename(top), subdir: sub || null, branch: g.branch, commit: g.commit }
}

export const CLI_VERSION = (() => {
  try {
    return JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version
  } catch {
    return '?'
  }
})()
