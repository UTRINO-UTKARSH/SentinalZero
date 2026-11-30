// Dependency fixes, computed without AI: set each vulnerable package to its safe version in the file
// that declares it. Lockfiles are never edited by hand — the report lists the install command that
// regenerates them (SentinalZero never runs installs itself: install scripts could execute code).
import { basename, dirname } from 'node:path'

const posixDir = (f) => (dirname(f) === '.' ? '' : `${dirname(f).split('\\').join('/')}/`)
const normPy = (n) => n.toLowerCase().replace(/[-_.]+/g, '-')

// -> [{ file, before, after, description, pkg, kind }]  (one entry per changed file)
export function planManifestFixes(findings, manifests, readFile) {
  const edits = new Map() // file -> { before, after, notes[] }
  const touch = (file, fn, note) => {
    let cur = edits.get(file)
    if (!cur) {
      const before = readFile(file)
      cur = { before, after: before, notes: [] }
    }
    const next = fn(cur.after)
    if (next != null && next !== cur.after) {
      cur.after = next
      cur.notes.push(note)
      edits.set(file, cur)
      return true
    }
    return false
  }
  const manual = []

  for (const f of findings) {
    const r = f.result
    const to = r.analysis?.safeVersion
    if (!to) continue
    const homes = manifests.filter((m) => f.sources.includes(m))
    let done = false
    for (const m of homes) {
      const name = basename(m).toLowerCase()
      const dir = posixDir(m)
      if (r.ecosystem === 'npm') {
        const pj = `${dir}package.json`
        try {
          readFile(pj)
        } catch {
          continue
        }
        done =
          (r.direct === false
            ? touch(pj, (t) => npmOverride(t, r.name, to), `${r.name}: override to ${to} (indirect, via ${r.via ?? 'a dependency'})`)
            : touch(pj, (t) => npmBump(t, r.name, to), `${r.name}: ${r.version} → ${to}`)) || done
      } else if (r.ecosystem === 'pypi' && /^requirements.*\.(txt|in)$/.test(name)) {
        done = touch(m, (t) => pyBump(t, r.name, to), `${r.name}: ${r.version} → ${to}`) || done
      } else if (r.ecosystem === 'maven' && name === 'pom.xml') {
        done = touch(m, (t) => pomBump(t, r.name, to), `${r.name}: ${r.version} → ${to}`) || done
      } else if (r.ecosystem === 'go' && name === 'go.mod') {
        done = touch(m, (t) => goBump(t, r.name, to), `${r.name}: v${r.version} → v${to}`) || done
      } else if (r.ecosystem === 'actions') {
        done = touch(m, (t) => actionBump(t, r.name, to), `${r.name}: → v${to} (pin to the commit SHA next)`) || done
      }
    }
    if (!done) manual.push({ pkg: r.name, ecosystem: r.ecosystem, to, how: r.analysis.remedy?.command ?? r.analysis.remedy?.title })
  }

  return {
    changes: [...edits.entries()].map(([file, e]) => ({ file, before: e.before, after: e.after, description: e.notes.join('; '), kind: 'dependency' })),
    manual,
  }
}

/* ---------- per format ---------- */

function indentOf(text) {
  return /\n( +|\t)"/.exec(text)?.[1] ?? '  '
}

export function npmBump(text, name, to) {
  const j = JSON.parse(text)
  let changed = false
  for (const sec of ['dependencies', 'devDependencies', 'optionalDependencies']) {
    const cur = j[sec]?.[name]
    if (typeof cur !== 'string' || /^(file:|link:|git|github:|workspace:|https?:)/.test(cur)) continue
    const prefix = /^[\^~]/.exec(cur)?.[0] ?? ''
    j[sec][name] = `${prefix}${to}`
    changed = true
  }
  return changed ? JSON.stringify(j, null, indentOf(text)) + (text.endsWith('\n') ? '\n' : '') : null
}

export function npmOverride(text, name, to) {
  const j = JSON.parse(text)
  j.overrides = { ...(j.overrides ?? {}), [name]: to }
  return JSON.stringify(j, null, indentOf(text)) + (text.endsWith('\n') ? '\n' : '')
}

export function pyBump(text, name, to) {
  const want = normPy(name)
  let changed = false
  const out = text.replace(/^([ \t]*)([A-Za-z0-9][A-Za-z0-9._-]*)(\[[^\]]*\])?[ \t]*(===?|~=|>=|<=|!=|>|<)?[ \t]*([^\s;#,]*)([^\n#;]*)/gm, (line, ws, n, extras = '', op, ver, rest) => {
    if (normPy(n) !== want) return line
    changed = true
    // keep the whitespace before an environment marker ("pkg==1.0 ; python_version > '3.8'")
    return `${ws}${n}${extras}==${to}${/\s*$/.exec(rest ?? '')[0]}`
  })
  return changed ? out : null
}

export function pomBump(text, name, to) {
  const [g, a] = name.split(':')
  let changed = false
  const props = [] // versions set through <properties>: updated after the dependency blocks
  let out = text.replace(/<dependency>([\s\S]*?)<\/dependency>/g, (block, inner) => {
    if (!new RegExp(`<groupId>\\s*${g.replace(/\./g, '\\.')}\\s*</groupId>`).test(inner) || !new RegExp(`<artifactId>\\s*${a}\\s*</artifactId>`).test(inner)) return block
    const v = /<version>\s*([^<]+?)\s*<\/version>/.exec(inner)
    if (!v) return block
    if (v[1].startsWith('${')) {
      props.push(v[1].slice(2, -1))
      return block
    }
    changed = true
    return block.replace(/<version>\s*[^<]+?\s*<\/version>/, `<version>${to}</version>`)
  })
  for (const prop of props) {
    const p = prop.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const re = new RegExp(`(<${p}>)\\s*[^<]*(</${p}>)`)
    if (re.test(out)) {
      out = out.replace(re, `$1${to}$2`)
      changed = true
    }
  }
  return changed ? out : null
}

export function goBump(text, mod, to) {
  const re = new RegExp(`^(\\s*(?:require\\s+)?${mod.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}\\s+)v[^\\s]+`, 'm')
  return re.test(text) ? text.replace(re, `$1v${to.replace(/^v/, '')}`) : null
}

export function actionBump(text, name, to) {
  const re = new RegExp(`(uses:\\s*['"]?${name.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}@)[^\\s'"#]+`, 'g')
  return re.test(text) ? text.replace(re, `$1v${to.replace(/^v/, '')}`) : null
}

// What to run after the manifest edits, per ecosystem present
export function followUp(findings) {
  const eco = new Set(findings.filter((f) => f.result.analysis?.safeVersion).map((f) => f.result.ecosystem))
  const out = []
  if (eco.has('npm')) out.push('npm install            # regenerate package-lock.json with the new versions (review the diff first)')
  if (eco.has('pypi')) out.push('pip install -r requirements.txt   # or: poetry lock && poetry install / pipenv lock')
  if (eco.has('maven')) out.push('mvn -q dependency:tree   # confirm the new versions resolve')
  if (eco.has('go')) out.push('go mod tidy')
  if (eco.has('cargo')) out.push('cargo update -p <crate> --precise <version>   # for each crate listed under "manual"')
  out.push('Run your test suite, then: sentinalzero scan   # confirm nothing vulnerable is left')
  return out
}
