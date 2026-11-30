// Walks a project: finds its dependency files and the source files that might use vulnerable packages.
// Read-only. Skips dependency folders, build output and anything that looks like a secrets file.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, extname, join, relative, sep } from 'node:path'

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'out', '.next', '.nuxt', 'vendor', 'venv', '.venv', 'env', '__pycache__', 'target', '.sentinalzero', 'coverage', '.cache', '.turbo', '.svelte-kit', 'bower_components', '.idea', '.vscode'])
const SOURCE_EXT = new Set(['.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs', '.vue', '.svelte', '.py', '.go', '.java', '.kt', '.rs'])
const SECRET_FILE = /^(\.env(\..*)?|.*\.(pem|key|p12|pfx|keystore|jks)|id_rsa.*|credentials.*|secrets?\..*)$/i
const MANIFEST = /^(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.ya?ml|package\.json|requirements.*\.(txt|in)|Pipfile\.lock|poetry\.lock|uv\.lock|go\.mod|Cargo\.lock|pom\.xml)$/i
const MAX_SOURCE_BYTES = 400 * 1024
const MAX_FILES = 20000

export const ECOSYSTEM_OF_EXT = { '.js': 'npm', '.jsx': 'npm', '.ts': 'npm', '.tsx': 'npm', '.mjs': 'npm', '.cjs': 'npm', '.vue': 'npm', '.svelte': 'npm', '.py': 'pypi', '.go': 'go', '.java': 'maven', '.kt': 'maven', '.rs': 'cargo' }

export function discover(root) {
  const manifests = []
  const sources = []
  let seen = 0
  const walk = (dir, depth) => {
    if (depth > 12 || seen > MAX_FILES) return
    let entries = []
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      if (++seen > MAX_FILES) return
      const full = join(dir, e.name)
      if (e.isSymbolicLink()) continue // never follow links out of the project
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name) && !(e.name.startsWith('.') && e.name !== '.github')) walk(full, depth + 1)
        continue
      }
      if (!e.isFile() || SECRET_FILE.test(e.name)) continue
      const rel = relative(root, full).split(sep).join('/')
      if (MANIFEST.test(e.name) || (/^\.github\/workflows\/[^/]+\.ya?ml$/.test(rel))) manifests.push(rel)
      else if (SOURCE_EXT.has(extname(e.name).toLowerCase())) {
        try {
          if (statSync(full).size <= MAX_SOURCE_BYTES) sources.push(rel)
        } catch {
          /* unreadable */
        }
      }
    }
  }
  walk(root, 0)
  return { manifests: preferLockfiles(manifests), allManifests: manifests, sources, truncated: seen > MAX_FILES }
}

// In one folder, a lockfile already lists everything package.json does (with exact versions)
function preferLockfiles(list) {
  const dirs = new Map()
  for (const f of list) {
    const d = f.includes('/') ? f.slice(0, f.lastIndexOf('/')) : '.'
    if (!dirs.has(d)) dirs.set(d, [])
    dirs.get(d).push(f)
  }
  const out = []
  for (const files of dirs.values()) {
    const names = files.map((f) => basename(f))
    const npmLock = names.some((n) => /^(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.ya?ml)$/i.test(n))
    for (const f of files) if (!(npmLock && basename(f) === 'package.json')) out.push(f)
  }
  return out
}

export const read = (root, rel) => readFileSync(join(root, rel), 'utf8')
