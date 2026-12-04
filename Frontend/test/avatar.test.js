import { describe, expect, it } from 'vitest'
import { avatarFor } from '../src/lib/avatar'

describe('avatarFor', () => {
  it('uses the repository owner on GitHub', () => {
    expect(avatarFor('https://github.com/lodash/lodash/issues/1')).toBe('https://github.com/lodash.png?size=72')
  })
  it("uses GitHub's own avatar for advisories", () => {
    expect(avatarFor('https://github.com/advisories/GHSA-xxxx')).toBe('https://github.com/github.png?size=72')
  })
  it("uses the publisher's own icon elsewhere", () => {
    expect(avatarFor('https://www.example.com/news/a?b=1')).toBe('https://www.example.com/favicon.ico')
  })
  it('gives nothing when the publisher is unknown', () => {
    expect(avatarFor('https://www.google.com/url?q=x')).toBeNull()
    expect(avatarFor('javascript:alert(1)')).toBeNull()
    expect(avatarFor('http://127.0.0.1/a')).toBeNull()
    expect(avatarFor('http://localhost/a')).toBeNull()
    expect(avatarFor(undefined)).toBeNull()
  })
})
