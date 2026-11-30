// Minimal Markdown renderer for SentinalZero reports. It builds React elements only (never innerHTML),
// so report text can't inject markup or scripts; links go through safeHref (http/https only).
// Supports: headings, paragraphs, lists (nested by indent), tables, fenced code (diffs coloured), hr,
// and inline `code`, **bold**, _italic_ and [links](url).
import { safeHref } from '../lib/format'

function inline(text, key = 'i') {
  const out = []
  const re = /(`[^`]+`)|(\*\*[^*]+\*\*)|(_[^_]+_)|(\[[^\]]+\]\([^)\s]+\))/g
  let last = 0
  let m
  let n = 0
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index))
    const t = m[0]
    const k = `${key}-${n++}`
    if (m[1]) out.push(<code key={k} className="rounded bg-black/50 px-1 py-0.5 font-mono text-[0.85em] text-emerald-300/90">{t.slice(1, -1)}</code>)
    else if (m[2]) out.push(<strong key={k} className="font-semibold text-white">{inline(t.slice(2, -2), k)}</strong>)
    else if (m[3]) out.push(<em key={k} className="text-zinc-400">{t.slice(1, -1)}</em>)
    else {
      const [, label, url] = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(t)
      const href = safeHref(url)
      out.push(href ? <a key={k} href={href} target="_blank" rel="noreferrer noopener" className="text-sky-300 hover:text-sky-200">{label}</a> : label)
    }
    last = m.index + t.length
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}

const cells = (row) => row.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim())

function Code({ lang, body }) {
  const lines = body.split('\n')
  return (
    <pre className="overflow-x-auto rounded-lg border border-white/[0.07] bg-black/60 p-3 font-mono text-[12px] leading-relaxed">
      {lines.map((l, i) => {
        const tone =
          lang === 'diff'
            ? l.startsWith('+++') || l.startsWith('---')
              ? 'text-zinc-500'
              : l.startsWith('+')
                ? 'bg-emerald-500/10 text-emerald-300'
                : l.startsWith('-')
                  ? 'bg-red-500/10 text-red-300'
                  : l.startsWith('@@')
                    ? 'text-sky-300/80'
                    : 'text-zinc-400'
            : 'text-zinc-300'
        return (
          <div key={i} className={tone}>
            {l || ' '}
          </div>
        )
      })}
    </pre>
  )
}

export default function Markdown({ text }) {
  const lines = String(text ?? '').replace(/\r\n/g, '\n').split('\n')
  const blocks = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    if (!line.trim()) {
      i++
      continue
    }
    const fence = /^```(\w*)/.exec(line)
    if (fence) {
      const body = []
      i++
      while (i < lines.length && !/^```/.test(lines[i])) body.push(lines[i++])
      i++
      blocks.push(<Code key={blocks.length} lang={fence[1]} body={body.join('\n')} />)
      continue
    }
    const h = /^(#{1,4})\s+(.*)$/.exec(line)
    if (h) {
      const size = ['text-2xl font-bold text-white', 'mt-6 text-lg font-semibold text-white', 'mt-4 text-base font-semibold text-zinc-100', 'mt-3 text-sm font-semibold text-zinc-200'][h[1].length - 1]
      blocks.push(
        <div key={blocks.length} className={size}>
          {inline(h[2], `h${blocks.length}`)}
        </div>,
      )
      i++
      continue
    }
    if (/^-{3,}\s*$/.test(line)) {
      blocks.push(<hr key={blocks.length} className="my-4 border-white/10" />)
      i++
      continue
    }
    if (/^\|/.test(line) && /^\|?[\s:|-]+\|?$/.test(lines[i + 1] ?? '')) {
      const head = cells(line)
      const rows = []
      i += 2
      while (i < lines.length && /^\|/.test(lines[i])) rows.push(cells(lines[i++]))
      blocks.push(
        <div key={blocks.length} className="overflow-x-auto">
          <table className="w-full min-w-[520px] text-left text-xs">
            <thead>
              <tr className="border-b border-white/10 text-zinc-500">
                {head.map((c, k) => (
                  <th key={k} className="px-2 py-1.5 font-semibold">
                    {inline(c, `th${k}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, ri) => (
                <tr key={ri} className="border-b border-white/[0.04] text-zinc-300">
                  {r.map((c, k) => (
                    <td key={k} className="px-2 py-1.5 align-top">
                      {inline(c, `td${ri}-${k}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      )
      continue
    }
    if (/^\s*([-*]|\d+\.)\s+/.test(line)) {
      const items = []
      while (i < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[i])) {
        const m = /^(\s*)([-*]|\d+\.)\s+(.*)$/.exec(lines[i])
        items.push({ depth: Math.min(3, Math.floor(m[1].length / 2)), ordered: /\d/.test(m[2]), text: m[3] })
        i++
      }
      const ordered = items[0].ordered
      blocks.push(
        <ul key={blocks.length} className="space-y-1 text-sm text-zinc-300">
          {items.map((it, k) => (
            <li key={k} className="flex gap-2" style={{ paddingLeft: `${it.depth * 1.25}rem` }}>
              <span className="shrink-0 text-zinc-500">{ordered && it.depth === 0 ? `${items.slice(0, k + 1).filter((x) => x.depth === 0).length}.` : '•'}</span>
              <span className="min-w-0 break-words">{inline(it.text, `li${blocks.length}-${k}`)}</span>
            </li>
          ))}
        </ul>,
      )
      continue
    }
    const para = []
    while (i < lines.length && lines[i].trim() && !/^(#{1,4}\s|```|\||\s*([-*]|\d+\.)\s|-{3,}\s*$)/.test(lines[i])) para.push(lines[i++])
    blocks.push(
      <p key={blocks.length} className="text-sm leading-relaxed text-zinc-300">
        {inline(para.join(' '), `p${blocks.length}`)}
      </p>,
    )
  }
  return <div className="space-y-3">{blocks}</div>
}
