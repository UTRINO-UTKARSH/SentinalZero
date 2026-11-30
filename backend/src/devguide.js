// Developer checklist for one vulnerable package — the practical steps after "it's vulnerable":
//   1. Am I using it?        a search command for imports of the package (and the vulnerable functions, when known)
//   2. Where does it come from? the full dependency chain + the tool command that shows it
//   3. Is the upgrade safe?  version jump (patch / minor / major) + changelog links
//   4. Did the fix work?     the command that shows the installed version afterwards
//   5. Malware?              incident-response steps
// Everything here is computed from the scan data (no AI).
import { looseCompare } from './semver.js'

// Python distributions whose import name differs from the package name
const PY_IMPORT = {
  pillow: 'PIL',
  pyyaml: 'yaml',
  beautifulsoup4: 'bs4',
  'scikit-learn': 'sklearn',
  'python-dateutil': 'dateutil',
  'python-dotenv': 'dotenv',
  pycryptodome: 'Crypto',
  'opencv-python': 'cv2',
  psycopg2: 'psycopg2',
  'psycopg2-binary': 'psycopg2',
  pyjwt: 'jwt',
  'protobuf': 'google.protobuf',
  'msgpack-python': 'msgpack',
}

export function importName(r) {
  if (r.ecosystem === 'pypi') return PY_IMPORT[r.name.toLowerCase()] ?? r.name.replace(/-/g, '_')
  if (r.ecosystem === 'cargo') return r.name.replace(/-/g, '_')
  if (r.ecosystem === 'maven') return r.name.split(':')[0] // groupId = usual Java package prefix
  return r.name
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// Short function names from database symbols: "ClientConn.Close" -> "Close", "lodash.template" -> "template"
const shortNames = (symbols) => [...new Set(symbols.map((s) => String(s).split(/[.:]/).pop()).filter((s) => /^[A-Za-z_]\w{2,}$/.test(s)))].slice(0, 8)

function usage(r, code) {
  const n = importName(r)
  const symbols = shortNames(code.flatMap((c) => c.symbols ?? []))
  const fnCheck = (glob) => (symbols.length ? `rg -n "\\b(${symbols.join('|')})\\s*\\(" ${glob}` : null)
  switch (r.ecosystem) {
    case 'npm':
      return {
        imports: `rg -n "['\\"]${esc(n)}(/[^'\\"]*)?['\\"]" -g "*.{js,jsx,ts,tsx,mjs,cjs}" -g "!node_modules"`,
        functions: fnCheck('-g "*.{js,jsx,ts,tsx,mjs,cjs}" -g "!node_modules"'),
        origin: `npm ls ${r.name}`,
        verify: `npm ls ${r.name}`,
      }
    case 'pypi':
      return {
        imports: `rg -n "^\\s*(import|from)\\s+${esc(n)}\\b" -g "*.py"`,
        functions: fnCheck('-g "*.py"'),
        origin: `pip install pipdeptree && pipdeptree -r -p ${r.name}`,
        verify: `pip show ${r.name}`,
      }
    case 'maven': {
      const [g, a] = r.name.split(':')
      return {
        imports: `rg -n "import\\s+${esc(g)}\\." -g "*.java" -g "*.kt"`,
        functions: fnCheck('-g "*.java" -g "*.kt"'),
        origin: `mvn dependency:tree -Dincludes=${g}:${a}`,
        verify: `mvn dependency:tree -Dincludes=${g}:${a}`,
      }
    }
    case 'go':
      return {
        imports: `rg -n "\\"${esc(n)}(/[^\\"]*)?\\"" -g "*.go"`,
        functions: fnCheck('-g "*.go"'),
        origin: `go mod why -m ${r.name}`,
        verify: `go list -m ${r.name}`,
      }
    case 'cargo':
      return {
        imports: `rg -n "\\b${esc(n)}::" -g "*.rs"`,
        functions: fnCheck('-g "*.rs"'),
        origin: `cargo tree -i ${r.name}`,
        verify: `cargo tree -i ${r.name} --depth 0`,
      }
    case 'actions':
      return { imports: `rg -n "uses:\\s*${esc(r.name)}@" .github/workflows`, functions: null, origin: null, verify: `rg -n "uses:\\s*${esc(r.name)}@" .github/workflows` }
    default:
      return { imports: null, functions: null, origin: null, verify: null }
  }
}

// How big is the jump from the installed version to the safe one?
export function upgradeJump(from, to) {
  if (!from || !to) return null
  const a = String(from).replace(/^v/, '').split(/[.-]/).map(Number)
  const b = String(to).replace(/^v/, '').split(/[.-]/).map(Number)
  if (!Number.isFinite(a[0]) || !Number.isFinite(b[0])) return null
  if ((looseCompare(to, from) ?? 0) <= 0) return null
  // in 0.x, a minor bump is a breaking change by semver convention
  const major = b[0] !== a[0] || (a[0] === 0 && b[1] !== a[1])
  const minor = !major && b[1] !== a[1]
  const jump = major ? 'major' : minor ? 'minor' : 'patch'
  return {
    from,
    to,
    jump,
    breaking: major,
    note: major
      ? `Major version jump (${from} → ${to}): expect breaking API changes. Read the changelog and run your tests before shipping.`
      : minor
        ? `Minor upgrade (${from} → ${to}): should be backwards-compatible; run your tests.`
        : `Patch upgrade (${from} → ${to}): bug/security fixes only, low risk.`,
  }
}

function links(r, info) {
  const out = []
  const repo = info?.repository
  if (info?.changelog) out.push({ label: 'Changelog', url: info.changelog })
  if (repo?.startsWith('https://github.com/')) out.push({ label: 'Release notes', url: `${repo}/releases` })
  else if (repo) out.push({ label: 'Source', url: repo })
  const enc = encodeURIComponent
  const page = {
    npm: `https://www.npmjs.com/package/${r.name}?activeTab=versions`,
    pypi: `https://pypi.org/project/${enc(r.name)}/#history`,
    maven: `https://central.sonatype.com/artifact/${r.name.split(':').map(enc).join('/')}/versions`,
    go: `https://pkg.go.dev/${r.name}?tab=versions`,
    cargo: `https://crates.io/crates/${enc(r.name)}/versions`,
    actions: `https://github.com/${r.name}/releases`,
  }[r.ecosystem]
  if (page) out.push({ label: 'All versions', url: page })
  return out
}

// What to do when the installed version is malware (it already ran on every machine that installed it)
function incident(r, vulns) {
  const since = vulns.find((v) => v.malicious)?.published?.slice(0, 10)
  const install = { npm: 'npm install / npm ci', pypi: 'pip install', cargo: 'cargo build', go: 'go build', maven: 'mvn install', actions: 'the workflow' }[r.ecosystem] ?? 'install'
  return [
    `Stop: don't deploy builds made with ${r.name}@${r.version}${since ? ` (published as malware on ${since})` : ''}.`,
    r.ecosystem === 'npm'
      ? `Remove it, then reinstall cleanly: delete node_modules, fix the version (see "Fix"), run npm cache clean --force, then npm ci from the updated lockfile.`
      : `Remove it and reinstall from a clean, updated lock/requirements file.`,
    `Assume secrets were stolen on every machine that ran ${install} with it (developer laptops and CI): rotate npm/PyPI/GitHub tokens, cloud keys, API keys and any wallet or signing keys those machines could read.`,
    `Check CI logs and network egress around the install time for unexpected outbound connections or new files.`,
    r.dev
      ? `It is a dev/build dependency: it did not ship to users, but it ran on build machines — focus on CI secrets and published artifacts built there.`
      : `If it was bundled into a frontend or published package, rebuild and redeploy everything built with it; users may have received the malicious code.`,
    `Run the SentinalZero package test again to confirm it is gone.`,
  ]
}

export function devGuide(r, vulns, analysis, info) {
  const code = analysis?.code ?? []
  const u = usage(r, code)
  const malware = vulns.some((v) => v.malicious)
  return {
    importName: importName(r),
    chain: r.chain ?? (r.via ? [r.via, r.name] : [r.name]),
    checks: [
      u.imports && { label: r.direct === false ? `Does your own code import ${r.name} directly? (it's also used through ${r.via ?? 'another package'})` : `Where your code imports ${r.name}`, command: u.imports },
      u.functions && { label: 'Do you call the vulnerable functions?', command: u.functions },
      u.origin && { label: 'Which of your dependencies pull it in', command: u.origin },
    ].filter(Boolean),
    upgrade: upgradeJump(r.version, analysis?.safeVersion),
    verify: u.verify ? { label: `After fixing, confirm the installed version is ${analysis?.safeVersion ?? 'gone'}`, command: u.verify } : null,
    links: links(r, info),
    incident: malware ? incident(r, vulns) : null,
  }
}
