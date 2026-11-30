// Unified diff between two texts (LCS on lines; small files are the norm for targeted fixes).
export function unifiedDiff(a, b, file, context = 3) {
  const x = a.split(/\r?\n/)
  const y = b.split(/\r?\n/)
  // trim common head/tail so the LCS table stays small
  let head = 0
  while (head < x.length && head < y.length && x[head] === y[head]) head++
  let tail = 0
  while (tail < x.length - head && tail < y.length - head && x[x.length - 1 - tail] === y[y.length - 1 - tail]) tail++
  const xs = x.slice(head, x.length - tail)
  const ys = y.slice(head, y.length - tail)
  if (!xs.length && !ys.length) return ''
  const ops = []
  if (xs.length * ys.length > 4_000_000) {
    xs.forEach((l) => ops.push(['-', l]))
    ys.forEach((l) => ops.push(['+', l]))
  } else {
    const n = xs.length
    const m = ys.length
    const L = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1))
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = xs[i] === ys[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1])
    let i = 0
    let j = 0
    while (i < n || j < m) {
      if (i < n && j < m && xs[i] === ys[j]) (ops.push([' ', xs[i]]), i++, j++)
      else if (i < n && (j === m || L[i + 1][j] >= L[i][j + 1])) (ops.push(['-', xs[i]]), i++)
      else (ops.push(['+', ys[j]]), j++)
    }
  }
  const before = x.slice(Math.max(0, head - context), head).map((l) => [' ', l])
  const after = x.slice(x.length - tail, Math.min(x.length, x.length - tail + context)).map((l) => [' ', l])
  const all = [...before, ...ops, ...after]
  const oldStart = Math.max(0, head - context) + 1
  const oldLen = all.filter((o) => o[0] !== '+').length
  const newLen = all.filter((o) => o[0] !== '-').length
  return [`--- a/${file}`, `+++ b/${file}`, `@@ -${oldStart},${oldLen} +${oldStart},${newLen} @@`, ...all.map(([s, l]) => `${s}${l}`)].join('\n')
}
