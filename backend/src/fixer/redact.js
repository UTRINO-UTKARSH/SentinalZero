// Blanks secrets before code leaves the machine: in what the AI sees and in the diffs of fix reports.
// Line numbers are preserved. This is pattern matching, so it lowers the risk rather than removing it.

const MARK = '<redacted>'
const WORDS = 'key|secret|passw(?:or)?d|pwd|token|credential|auth|bearer|mnemonic|seed|salt|signature'

// a quoted value assigned to anything named like a secret: every long string on that line is blanked
const NAMED = new RegExp(`\\w*(?:${WORDS})\\w*['"]?\\s*[:=]\\s*['"\`][^'"\`]{6,}['"\`]|(?:x-api[\\w-]*|x-auth[\\w-]*|api-key|authorization|cookie)['"]?\\s*[:=,]\\s*['"\`][^'"\`]{6,}['"\`]`, 'i')

const INLINE = [
  /(\b[a-z][a-z0-9+.-]*:\/\/[^\s'"`/:@]*:)[^\s'"`/]+(?=@)/gi, // password inside a URL
  /(https:\/\/hooks\.slack\.com\/services\/)[\w/-]+/gi,
  /(https:\/\/(?:\w+\.)?discord(?:app)?\.com\/api\/webhooks\/)[\w/-]+/gi,
  /()eyJ[\w-]{8,}\.eyJ[\w-]{8,}\.[\w-]+/g, // JWT
  /()(?:AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{30,}|gsk_[A-Za-z0-9]{20,}|\b(?:sk|pk|rk)[-_](?:live|test|proj)?[-_]?[A-Za-z0-9_-]{16,}|xox[abpr]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{30,})/g,
  /(\bBearer\s+)[A-Za-z0-9._~+/-]{12,}=*/g,
]

// unquoted KEY=value / key: value, as in .env, shell, Docker and YAML files
const ENV_LINE = new RegExp(`^(\\s*(?:-\\s+)?(?:export\\s+|ENV\\s+)?[A-Z0-9_]*(?:${WORDS.toUpperCase()})[A-Z0-9_]*\\s*[=:]\\s*)(?!process\\.|os\\.|env\\.|\\$|<)[^\\s'"\`(){}\\[\\]]{4,}`)

function redactLine(line) {
  let out = line
  for (const re of INLINE) out = out.replace(re, `$1${MARK}`)
  out = out.replace(ENV_LINE, `$1${MARK}`)
  if (NAMED.test(line)) out = out.replace(/(['"`])[^'"`]{6,}\1/g, `$1${MARK}$1`)
  return out
}

export function redact(lines) {
  const redacted = new Set()
  let inKey = false
  const out = lines.map((l, i) => {
    const begins = /-----BEGIN [A-Z ]*PRIVATE KEY/.test(l)
    if (begins || inKey) {
      inKey = !/-----END [A-Z ]*PRIVATE KEY/.test(l)
      redacted.add(i)
      return MARK
    }
    const clean = redactLine(l)
    if (clean !== l) redacted.add(i)
    return clean
  })
  return { lines: out, redacted }
}

// a unified diff: redact what follows the +, - or space marker
export function redactDiff(diff) {
  const lines = String(diff ?? '').split('\n')
  const markers = lines.map((l) => (/^[+\- ]/.test(l) ? l[0] : ''))
  const clean = redact(lines.map((l, i) => l.slice(markers[i].length))).lines
  return clean.map((l, i) => markers[i] + l).join('\n')
}
