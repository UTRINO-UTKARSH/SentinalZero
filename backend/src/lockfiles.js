// Reads dependency files into one list of { name, version, range, ecosystem, direct, dev }.
//   - lockfiles give EXACT installed versions, including every transitive (indirect) dependency
//   - manifests (package.json, requirements.txt with ranges) only give ranges -> resolved later
// Supported: package-lock.json (v1-v3), npm-shrinkwrap.json, yarn.lock (v1 + berry), pnpm-lock.yaml,
// package.json, requirements*.txt, Pipfile.lock, poetry.lock, uv.lock, go.mod, Cargo.lock, pom.xml,
// GitHub Actions workflows (.github/workflows/*.yml).
// Everything here is plain text parsing: nothing in the file is executed.

import { isExact } from './semver.js'

export const MAX_PACKAGES = 5000
export const ECOSYSTEMS = ['npm', 'pypi', 'go', 'cargo', 'maven', 'actions']
export const OSV_ECOSYSTEM = { npm: 'npm', pypi: 'PyPI', go: 'Go', cargo: 'crates.io', maven: 'Maven', actions: 'GitHub Actions' }

const NAME_OK = /^[@\w][\w.@/:+-]{0,213}$/

const pkg = (name, version, ecosystem, extra = {}) => ({
  name,
  version: version && isLooseVersion(version) ? version : null,
  range: extra.range ?? null,
  ecosystem,
  direct: extra.direct ?? null, // null = unknown (lockfile without its manifest)
  dev: Boolean(extra.dev),
  ...(extra.via ? { via: extra.via } : {}),
  ...(extra.ref ? { ref: extra.ref } : {}),
})

const isLooseVersion = (v) => /^\d+(\.\d+){0,3}([-+.][0-9A-Za-z.-]+)?$/.test(v)

function finish(format, list, warnings = []) {
  const seen = new Map()
  for (const p of list) {
    if (!p || !NAME_OK.test(p.name)) continue
    const k = `${p.ecosystem}:${p.name}@${p.version ?? p.range ?? ''}`
    const prev = seen.get(k)
    // the same package can appear twice (dev + prod): keep the "most exposed" flags
    if (prev) {
      prev.direct = prev.direct || p.direct
      prev.dev = prev.dev && p.dev
    } else seen.set(k, { ...p })
  }
  let packages = [...seen.values()]
  if (packages.length > MAX_PACKAGES) {
    warnings.push(`Only the first ${MAX_PACKAGES} of ${packages.length} packages are tested.`)
    // keep direct dependencies first
    packages = packages.sort((a, b) => Number(Boolean(b.direct)) - Number(Boolean(a.direct))).slice(0, MAX_PACKAGES)
  }
  return { format, packages, warnings }
}

/* ---------------- npm ---------------- */

function npmLock(json) {
  const root = json.packages?.[''] ?? {}
  const directNames = new Set(Object.keys({ ...root.dependencies, ...root.optionalDependencies, ...root.devDependencies }))
  const list = []
  if (json.packages) {
    // v2 / v3: flat map of every installed folder
    for (const [path, e] of Object.entries(json.packages)) {
      if (!path || e.link || !path.includes('node_modules/')) continue
      const name = e.name ?? path.slice(path.lastIndexOf('node_modules/') + 'node_modules/'.length)
      const top = path === `node_modules/${name}`
      const parent = path.slice(0, path.lastIndexOf('/node_modules/'))
      list.push(
        pkg(name, e.version, 'npm', {
          direct: top && directNames.has(name),
          dev: Boolean(e.dev || e.devOptional),
          via: top ? undefined : parent.slice(parent.lastIndexOf('node_modules/') + 'node_modules/'.length),
        }),
      )
    }
    // Hoisted indirect packages sit at the top of node_modules, so their path doesn't say who needs them:
    // read it from the other entries' dependency lists (prefer a direct dependency as the parent)
    const parents = new Map()
    for (const [path, e] of Object.entries(json.packages)) {
      const name = path ? (e.name ?? path.slice(path.lastIndexOf('node_modules/') + 'node_modules/'.length)) : null
      if (!name) continue
      for (const dep of Object.keys({ ...e.dependencies, ...e.optionalDependencies, ...e.peerDependencies })) {
        if (!parents.has(dep)) parents.set(dep, [])
        parents.get(dep).push(name)
      }
    }
    const parentOf = (name) => {
      const ps = parents.get(name) ?? []
      return ps.find((n) => directNames.has(n)) ?? ps[0]
    }
    for (const p of list) {
      if (p.direct !== false) continue
      if (!p.via) {
        const via = parentOf(p.name)
        if (via) p.via = via
      }
      // full path from your package.json down to this one: express > body-parser > qs
      const chain = [p.name]
      let cur = p.via
      while (cur && !chain.includes(cur) && chain.length < 8) {
        chain.unshift(cur)
        if (directNames.has(cur)) break
        cur = parentOf(cur)
      }
      if (chain.length > 1) p.chain = chain
    }
  } else if (json.dependencies) {
    // v1: nested tree
    const walk = (deps, parent) => {
      for (const [name, e] of Object.entries(deps ?? {})) {
        // v1 hoists indirect packages to the top level too, so "direct" is unknown there
        list.push(pkg(name, e.version, 'npm', { direct: parent ? false : null, dev: e.dev, via: parent ?? undefined }))
        walk(e.dependencies, name)
      }
    }
    walk(json.dependencies, null)
  }
  return list
}

function packageJson(json, warnings) {
  const list = []
  const add = (deps, dev) => {
    for (const [key, spec] of Object.entries(deps ?? {})) {
      let name = key
      let s = String(spec).trim()
      // "a": "npm:lodash@4.17.15" installs lodash under the name a: test what is really installed
      const alias = /^npm:((?:@[^@/]+\/)?[^@]+)(?:@(.*))?$/.exec(s)
      if (alias) [name, s] = [alias[1], alias[2] || '*']
      else if (/^(git[+:]|github:|https?:|file:|link:|workspace:|portal:)|^[\w.-]+\/[\w.-]+(#|$)/.test(s)) {
        warnings.push(`${key}: not installed from the npm registry (${s.slice(0, 60)}), so it was NOT tested.`)
        continue
      }
      if (isExact(s)) list.push(pkg(name, s, 'npm', { direct: true, dev }))
      else list.push(pkg(name, null, 'npm', { direct: true, dev, range: s }))
    }
  }
  add(json.dependencies, false)
  add(json.optionalDependencies, false)
  add(json.devDependencies, true)
  if (list.some((p) => p.range)) {
    warnings.push(
      'package.json only has version ranges (like ^5.6.0). Each range is resolved to the version npm would install today; upload package-lock.json to test what you actually have installed, including indirect dependencies.',
    )
  }
  return list
}

// yarn.lock v1 ("name@range", version "x") and berry ("name@npm:range", version: x)
function yarnLock(text) {
  const list = []
  let names = null
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || line.startsWith('#')) continue
    if (!/^\s/.test(line)) {
      names = line
        .replace(/:$/, '')
        .split(/,\s*/)
        .map((spec) => spec.replace(/^"|"$/g, '').trim())
        .map((spec) => {
          const at = spec.indexOf('@', 1)
          if (at <= 0) return null
          const alias = /^npm:((?:@[^@/]+\/)?[^@]+)@/.exec(spec.slice(at + 1))
          return alias ? alias[1] : spec.slice(0, at)
        })
        .filter((n) => n && n !== '__metadata')
      continue
    }
    const m = /^\s+version:?\s+"?([^"\s]+)"?/.exec(line)
    if (m && names?.length) {
      for (const n of new Set(names)) list.push(pkg(n, m[1], 'npm'))
      names = null
    }
  }
  return list
}

// pnpm-lock.yaml v5 (/name/1.0.0), v6 (/name@1.0.0) and v9 (name@1.0.0)
function pnpmLock(text) {
  const list = []
  const direct = new Map() // name -> dev?
  let section = null
  let importerSection = null
  let lastName = null
  for (const line of text.split(/\r?\n/)) {
    if (/^\S/.test(line)) {
      section = line.replace(/:.*$/, '')
      importerSection = null
      continue
    }
    if (section === 'importers' || section === 'dependencies' || section === 'devDependencies') {
      // v9: importers -> . -> dependencies -> name -> version
      const sec = /^\s{2,4}(dependencies|devDependencies|optionalDependencies):\s*$/.exec(line)
      if (sec) {
        importerSection = sec[1]
        continue
      }
      if (section !== 'importers') importerSection = section
      const dep = /^\s{2,6}('?[@\w][^:']*'?):\s*(\S+)?\s*$/.exec(line)
      if (dep && importerSection && !/^\s+(specifier|version):/.test(line)) {
        lastName = dep[1].replace(/'/g, '')
        if (!['.', 'specifier', 'version'].includes(lastName)) direct.set(lastName, importerSection === 'devDependencies')
      }
      continue
    }
    if (section === 'packages' || section === 'snapshots') {
      const m = /^\s{2}'?\/?((?:@[^/@]+\/)?[^/@(]+)[@/]([^(':]+)/.exec(line)
      if (m && /^\s{2}\S/.test(line)) list.push(pkg(m[1], m[2].trim(), 'npm'))
    }
  }
  for (const p of list) {
    if (direct.has(p.name)) {
      p.direct = true
      p.dev = direct.get(p.name)
    } else p.direct = direct.size ? false : null
  }
  return list
}

/* ---------------- Python ---------------- */

function requirements(text, warnings) {
  const list = []
  for (let line of text.split(/\r?\n/)) {
    line = line.replace(/\s#.*$|^#.*$/, '').trim()
    if (!line) continue
    if (/^(-r|-c|--requirement|--constraint)(\s|=)/.test(line)) {
      warnings.push(`"${line.slice(0, 80)}" points to another file, which was NOT read: upload or scan that file too.`)
      continue
    }
    if (/^(-e|--editable)(\s|=)|^(git|hg|svn|bzr)\+|^https?:|\s@\s*(git\+|https?:|file:)/.test(line)) {
      warnings.push(`Not installed from PyPI, so NOT tested: ${line.replace(/\/\/[^/\s]*@/, '//').slice(0, 80)}`)
      continue
    }
    if (line.startsWith('-')) continue
    line = line.split(';')[0].trim() // environment markers
    const m = /^([A-Za-z0-9][A-Za-z0-9._-]*)(\[[^\]]*\])?\s*(===?|~=|>=|<=|!=|>|<)?\s*([^,\s]*)(.*)$/.exec(line)
    if (!m) continue
    const name = m[1].toLowerCase()
    if (m[3] === '==' || m[3] === '===') list.push(pkg(name, m[4], 'pypi', { direct: true }))
    else list.push(pkg(name, null, 'pypi', { direct: true, range: m[3] ? `${m[3]}${m[4]}${m[5]}`.trim() : null }))
  }
  return list
}

function pipfileLock(json) {
  const list = []
  for (const [sec, dev] of [
    ['default', false],
    ['develop', true],
  ]) {
    for (const [name, e] of Object.entries(json[sec] ?? {})) list.push(pkg(name.toLowerCase(), String(e.version ?? '').replace(/^==/, ''), 'pypi', { dev }))
  }
  return list
}

// TOML [[package]] blocks: poetry.lock, uv.lock (pypi) and Cargo.lock (cargo)
function tomlPackages(text, ecosystem) {
  const list = []
  for (const block of text.split(/^\[\[package\]\]\s*$/m).slice(1)) {
    const name = /^name\s*=\s*"([^"]+)"/m.exec(block)?.[1]
    const version = /^version\s*=\s*"([^"]+)"/m.exec(block)?.[1]
    if (name) list.push(pkg(ecosystem === 'pypi' ? name.toLowerCase() : name, version, ecosystem))
  }
  return list
}

/* ---------------- Go / Maven / GitHub Actions ---------------- */

function goMod(text) {
  const list = []
  const body = text.replace(/\/\/(?! indirect).*$/gm, '')
  const lines = []
  for (const m of body.matchAll(/^require\s*\(([\s\S]*?)^\)/gm)) lines.push(...m[1].split(/\r?\n/))
  for (const m of body.matchAll(/^require\s+([^\s(]+\s+\S+.*)$/gm)) lines.push(m[1])
  for (const l of lines) {
    const m = /^\s*(\S+)\s+v?(\S+)(\s*\/\/\s*indirect)?/.exec(l)
    if (m) list.push(pkg(m[1], m[2].replace(/\+incompatible$/, ''), 'go', { direct: !m[3] }))
  }
  return list
}

function pomXml(text, warnings) {
  const props = {}
  const propsBlock = /<properties>([\s\S]*?)<\/properties>/.exec(text)?.[1] ?? ''
  for (const m of propsBlock.matchAll(/<([\w.-]+)>([^<]*)<\/\1>/g)) props[m[1]] = m[2].trim()
  const list = []
  let unresolved = 0
  const deps = text.replace(/<dependencyManagement>[\s\S]*?<\/dependencyManagement>/g, '').replace(/<plugins>[\s\S]*?<\/plugins>/g, '')
  for (const m of deps.matchAll(/<dependency>([\s\S]*?)<\/dependency>/g)) {
    const tag = (t) => new RegExp(`<${t}>\\s*([^<]+?)\\s*</${t}>`).exec(m[1])?.[1]
    const g = tag('groupId')
    const a = tag('artifactId')
    let v = tag('version')
    if (!g || !a) continue
    if (v?.startsWith('${')) v = props[v.slice(2, -1)] ?? null
    if (!v) unresolved++
    list.push(pkg(`${g}:${a}`, v, 'maven', { direct: true, dev: tag('scope') === 'test' }))
  }
  if (unresolved) warnings.push(`${unresolved} Maven dependencies have no explicit version (set by a parent POM or BOM) and are tested without one.`)
  return list
}

// uses: owner/repo@ref   (refs that are not a full commit SHA can be moved by whoever controls the tag)
function workflow(text) {
  const list = []
  for (const m of text.matchAll(/^\s*-?\s*uses:\s*['"]?([^'"\s#]+)['"]?/gm)) {
    const spec = m[1]
    if (spec.startsWith('./') || spec.startsWith('docker://')) continue
    const at = spec.lastIndexOf('@')
    if (at < 1) continue
    const name = spec.slice(0, at).split('/').slice(0, 2).join('/')
    const ref = spec.slice(at + 1)
    const version = /^v?\d+\.\d+\.\d+$/.test(ref) ? ref.replace(/^v/, '') : null
    list.push(pkg(name, version, 'actions', { direct: true, ref }))
  }
  return list
}

/* ---------------- entry point ---------------- */

export function parseManifest(fileName, text) {
  const file = String(fileName ?? '').split(/[\\/]/).pop().toLowerCase()
  const src = String(text ?? '').replace(/^﻿/, '')
  const warnings = []
  const json = () => {
    try {
      return JSON.parse(src)
    } catch {
      throw Object.assign(new Error(`${fileName} is not valid JSON`), { status: 400 })
    }
  }

  if (file === 'packages.lock.json') throw Object.assign(new Error('NuGet (.NET) lockfiles are not supported yet, so nothing was tested.'), { status: 400 })
  if (file === 'package-lock.json' || file === 'npm-shrinkwrap.json') return finish('package-lock.json', npmLock(json()), warnings)
  if (file === 'package.json') {
    const j = json()
    if (j.lockfileVersion) return finish('package-lock.json', npmLock(j), warnings)
    return finish('package.json', packageJson(j, warnings), warnings)
  }
  if (file === 'yarn.lock') return finish('yarn.lock', yarnLock(src), warnings)
  if (file === 'pnpm-lock.yaml' || file === 'pnpm-lock.yml') return finish('pnpm-lock.yaml', pnpmLock(src), warnings)
  if (file === 'pipfile.lock') return finish('Pipfile.lock', pipfileLock(json()), warnings)
  if (file === 'poetry.lock' || file === 'uv.lock') return finish(file, tomlPackages(src, 'pypi'), warnings)
  if (file === 'cargo.lock') return finish('Cargo.lock', tomlPackages(src, 'cargo'), warnings)
  if (file === 'go.mod') return finish('go.mod', goMod(src), warnings)
  if (file === 'pom.xml') return finish('pom.xml', pomXml(src, warnings), warnings)
  if (/\.ya?ml$/.test(file) && /^\s*-?\s*uses:/m.test(src)) return finish('GitHub Actions workflow', workflow(src), warnings)
  if (/requirements.*\.(txt|in)$/.test(file) || file === 'constraints.txt') {
    const list = requirements(src, warnings)
    if (list.some((p) => !p.version)) warnings.push('Some requirements have no pinned version (==). They are tested at the latest release; use `pip freeze` output or a lockfile for exact versions.')
    return finish('requirements.txt', list, warnings)
  }
  // content sniffing for files with unusual names
  const t = src.trimStart()
  if (t.startsWith('{')) {
    const j = json()
    if (j.lockfileVersion) return finish('package-lock.json', npmLock(j), warnings)
    if (j._meta && (j.default || j.develop)) return finish('Pipfile.lock', pipfileLock(j), warnings)
    // package.json dependencies are name -> version text; anything nested is some other format
    const specs = Object.values({ ...j.dependencies, ...j.devDependencies })
    if (specs.length && specs.every((v) => typeof v === 'string')) return finish('package.json', packageJson(j, warnings), warnings)
  }
  if (/^# (THIS IS AN AUTOGENERATED FILE|yarn lockfile)/m.test(src) || /^__metadata:/m.test(src)) return finish('yarn.lock', yarnLock(src), warnings)
  if (/^lockfileVersion:/m.test(src)) return finish('pnpm-lock.yaml', pnpmLock(src), warnings)
  if (/^module\s+\S+/m.test(src) && /^require/m.test(src)) return finish('go.mod', goMod(src), warnings)
  if (/^\[\[package\]\]/m.test(src)) return finish('lockfile', tomlPackages(src, /checksum = "[0-9a-f]{64}"/.test(src) ? 'cargo' : 'pypi'), warnings)
  throw Object.assign(
    new Error(
      `Unrecognised file "${fileName}". Supported: package-lock.json, yarn.lock, pnpm-lock.yaml, package.json, requirements.txt, Pipfile.lock, poetry.lock, uv.lock, go.mod, Cargo.lock, pom.xml, GitHub Actions workflow.`,
    ),
    { status: 400 },
  )
}
