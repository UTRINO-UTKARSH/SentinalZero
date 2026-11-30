// Dependency fixes, computed without AI: set each vulnerable package to its safe version in the file
// that declares it. Lockfiles are never edited by hand — the report lists the install command that
// regenerates them (SentinalZero never runs installs itself: install scripts could execute code).
import { basename, dirname } from 'node:path'

const posixDir = (f) => (dirname(f) === '.' ? '' : `${dirname(f).split('\\').join('/')}/`)
const normPy = (n) => n.toLowerCase().replace(/[-_.]+/g, '-')

// -> [{ file, before, after, description, pkg, kind }]  (one entry per changed file)
// installed: Map name -> Set of every installed version (from the lockfile), so an override never
// touches a copy on another major line that we aren't fixing
export function planManifestFixes(findings, manifests, readFile, installed = new Map()) {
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
  const indirect = new Map() // package.json -> [{ name, version, to, via }] (decided together below)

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
        if (r.direct === false) {
          if (!indirect.has(pj)) indirect.set(pj, [])
          indirect.get(pj).push({ name: r.name, version: r.version, to, via: r.via ?? null, malicious: r.vulns.some((v) => v.malicious) })
          done = true
        } else done = touch(pj, (t) => npmBump(t, r.name, to), `${r.name}: ${r.version} → ${to}`) || done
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

  // npm overrides force ONE version on every copy of a package, so they must not break anything:
  //  - only within the same major version (a major jump can break the package that depends on it)
  //  - one major line for the package -> a single override with the highest fix on that line
  //  - several major lines (minimist 0.x and 1.x) -> per-parent overrides: { "coveralls": { "minimist": "1.2.6" } }
  //  - a fix that needs a new major -> no override; the report says which parent to upgrade
  for (const [pj, list] of indirect) {
    const byName = new Map()
    for (const x of list) {
      if (!byName.has(x.name)) byName.set(x.name, [])
      byName.get(x.name).push(x)
    }
    const plan = {} // name -> version | { parent: { name: version } }
    const notes = []
    for (const [name, items] of byName) {
      const ok = []
      for (const x of items) {
        if (majorOf(x.version) === majorOf(x.to)) ok.push(x)
        else
          manual.push({
            pkg: name,
            ecosystem: 'npm',
            to: x.to,
            how: `${name}@${x.version} needs a major upgrade (→ ${x.to}) that an override could break. Upgrade ${x.via ?? 'the package that pulls it in'} to a release that depends on ${name} ${majorOf(x.to)}.x${x.malicious ? ' — or remove it: this version is malware' : ''}.`,
          })
      }
      if (!ok.length) continue
      const majors = new Set([...ok.map((x) => x.version), ...(installed.get(name) ?? [])].map(majorOf))
      if (majors.size === 1) {
        const to = maxBy(ok.map((x) => x.to))
        plan[name] = to
        notes.push(`${name}: override to ${to} (indirect, via ${[...new Set(ok.map((x) => x.via ?? '?'))].join(', ')})`)
      } else {
        for (const x of ok) {
          if (!x.via) {
            manual.push({ pkg: name, ecosystem: 'npm', to: x.to, how: `several versions of ${name} are installed; upgrade the package that pulls in ${name}@${x.version}` })
            continue
          }
          plan[x.via] = { ...(typeof plan[x.via] === 'object' ? plan[x.via] : {}), [name]: x.to }
          notes.push(`${name}: override to ${x.to} only under ${x.via}`)
        }
      }
    }
    if (Object.keys(plan).length) touch(pj, (t) => npmOverrides(t, plan), notes.join('; '))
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
  return npmOverrides(text, { [name]: to })
}

// plan: { name: version } or { parent: { name: version } } — merged into existing overrides
export function npmOverrides(text, plan) {
  const j = JSON.parse(text)
  const cur = { ...(j.overrides ?? {}) }
  for (const [k, v] of Object.entries(plan)) cur[k] = typeof v === 'object' && typeof cur[k] === 'object' ? { ...cur[k], ...v } : v
  j.overrides = cur
  return JSON.stringify(j, null, indentOf(text)) + (text.endsWith('\n') ? '\n' : '')
}

// "1.2.3" -> "1"; for 0.x the minor is the compatibility line ("0.2.4" -> "0.2")
export function majorOf(v) {
  const [a, b] = String(v ?? '').replace(/^v/, '').split('.')
  return a === '0' ? `0.${b}` : a
}

function maxBy(versions) {
  return versions.reduce((best, v) => {
    const pa = best.split('.').map(Number)
    const pb = v.split('.').map(Number)
    for (let i = 0; i < 3; i++) if ((pb[i] ?? 0) !== (pa[i] ?? 0)) return (pb[i] ?? 0) > (pa[i] ?? 0) ? v : best
    return best
  })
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
