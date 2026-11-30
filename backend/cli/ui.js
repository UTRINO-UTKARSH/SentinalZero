// Terminal helpers: colours (only on a real terminal), prompts, hidden input for secrets.
import { createInterface } from 'node:readline/promises'

export const tty = process.stdout.isTTY
const c = (code) => (s) => (tty ? `\x1b[${code}m${s}\x1b[0m` : String(s))
export const red = c(31)
export const green = c(32)
export const yellow = c(33)
export const cyan = c(36)
export const dim = c(2)
export const bold = c(1)
export const say = (...a) => console.log(...a)

// One line reader for the whole process. Lines are queued, so piped input (several lines at once)
// works the same as typing; when input ends, pending and future questions resolve to null.
let rl = null
const queue = []
const waiting = []
let ended = false
function reader() {
  if (rl) return rl
  rl = createInterface({ input: process.stdin, output: process.stdout, terminal: Boolean(process.stdin.isTTY) })
  rl.on('line', (l) => (waiting.length ? waiting.shift()(l) : queue.push(l)))
  rl.on('close', () => {
    ended = true
    while (waiting.length) waiting.shift()(null)
  })
  return rl
}
// Close on purpose (e.g. to read a hidden secret): not the same as input ending, so the
// next ask() opens a fresh reader instead of returning null
export function closePrompt() {
  const r = rl
  rl = null
  r?.removeAllListeners('close')
  r?.close()
}
// -> the answer, or null when input has ended (Ctrl+D / end of piped input)
export function ask(q) {
  reader()
  process.stdout.write(q)
  if (queue.length) {
    const l = queue.shift()
    if (!process.stdin.isTTY) process.stdout.write(`${l}\n`) // echo piped input so transcripts read naturally
    return Promise.resolve(l)
  }
  if (ended) return Promise.resolve(null)
  return new Promise((resolve) =>
    waiting.push((l) => {
      if (l != null && !process.stdin.isTTY) process.stdout.write(`${l}\n`)
      resolve(l)
    }),
  )
}

// Read a secret without echoing it
export function askHidden(q) {
  if (!process.stdin.isTTY) return ask(q).then((v) => (v ?? '').trim())
  closePrompt()
  return new Promise((resolve) => {
    process.stdout.write(q)
    const stdin = process.stdin
    let value = ''
    stdin.setRawMode(true)
    stdin.resume()
    stdin.setEncoding('utf8')
    const onData = (ch) => {
      for (const k of ch) {
        if (k === '\r' || k === '\n') {
          stdin.setRawMode(false)
          stdin.pause()
          stdin.off('data', onData)
          process.stdout.write('\n')
          return resolve(value.trim())
        }
        if (k === '\u0003') process.exit(130) // Ctrl+C
        if (k === '\u007f' || k === '\b') value = value.slice(0, -1)
        else value += k
      }
    }
    stdin.on('data', onData)
  })
}

export const colourDiff = (diff) => diff.split('\n').map((l) => (l.startsWith('+') && !l.startsWith('+++') ? green(l) : l.startsWith('-') && !l.startsWith('---') ? red(l) : dim(l))).join('\n')
