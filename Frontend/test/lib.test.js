import { describe, expect, test } from 'vitest'
import { money, moneyRange, safeHref } from '../src/lib/format'
import { parsePackages, pkgKey, resultKey } from '../src/lib/packages'

describe('safeHref (no script links from scraped sources)', () => {
  test('keeps http(s) links', () => {
    expect(safeHref('https://github.com/advisories/GHSA-1')).toBe('https://github.com/advisories/GHSA-1')
    expect(safeHref('http://example.com/a?b=1')).toBe('http://example.com/a?b=1')
  })
  test('drops javascript:, data:, vbscript: and junk', () => {
    expect(safeHref('javascript:alert(1)')).toBeUndefined()
    expect(safeHref(' JaVaScRiPt:alert(1)')).toBeUndefined()
    expect(safeHref('data:text/html,<script>alert(1)</script>')).toBeUndefined()
    expect(safeHref('vbscript:msgbox(1)')).toBeUndefined()
    expect(safeHref('/relative/path')).toBeUndefined()
    expect(safeHref(null)).toBeUndefined()
  })
})

describe('money', () => {
  test('Indian units for ₹, K/M for $', () => {
    expect(money(25_00_00_000)).toBe('₹25 Cr')
    expect(money(4_50_000)).toBe('₹4.5 L')
    expect(money(1_200)).toBe('₹1,200')
    expect(money(2_500_000, 'USD')).toBe('$2.5M')
    expect(moneyRange({ low: 1e5, high: 3e5, currency: 'INR' })).toBe('₹1 L – ₹3 L')
    expect(moneyRange(null)).toBe('—')
  })
})

describe('parsePackages (pasted lists)', () => {
  test('exact versions, ranges and bare names', () => {
    const list = parsePackages('chalk@5.6.1\nlodash@^4.17.0\nrequests==2.31.0\nDjango>=3.2\nexpress\n# comment')
    const by = Object.fromEntries(list.map((p) => [p.name, p]))
    expect(by.chalk).toMatchObject({ version: '5.6.1', range: null, ecosystem: 'npm' })
    expect(by.lodash).toMatchObject({ version: null, range: '^4.17.0' })
    expect(by.requests).toMatchObject({ version: '2.31.0', ecosystem: 'pypi' })
    expect(by.django).toMatchObject({ version: null, range: '>=3.2', ecosystem: 'pypi' })
    expect(by.express).toMatchObject({ version: null, range: null })
  })
  test('upload fallback: a plain list file parses, chat text does not (it goes to "Extract with AI")', async () => {
    const { readFileSync } = await import('node:fs')
    const share = (text) => {
      const lines = text.split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith('#'))
      return parsePackages(text).length / lines.length
    }
    expect(share('chalk@5.6.1\nlodash 4.17.20\nrequests==2.31.0\n')).toBeGreaterThanOrEqual(0.6)
    expect(share(readFileSync(new URL('../../test-data/messy-paste.txt', import.meta.url), 'utf8'))).toBeLessThan(0.6)
  })

  test('a result matches its package even when the version was resolved from a range', () => {
    const p = { name: 'lodash', version: null, range: '^4.17.0', ecosystem: 'npm' }
    const r = { ...p, version: '4.17.21', requestedVersion: null }
    expect(resultKey(r)).toBe(pkgKey(p))
  })
})
