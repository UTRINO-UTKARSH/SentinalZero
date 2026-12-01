import assert from 'node:assert/strict'
import { generateKeyPairSync, sign } from 'node:crypto'
import { test } from 'node:test'
import { createClerkVerifier, issuerFromPublishableKey } from '../src/clerk.js'

const ISS = 'https://demo-app-12.clerk.accounts.dev'
const pk = 'pk_test_' + Buffer.from('demo-app-12.clerk.accounts.dev$').toString('base64')
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' }
const fetchImpl = async (url) => (assert.equal(url, `${ISS}/.well-known/jwks.json`), Response.json({ keys: [jwk] }))
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
const jwt = (claims, key = privateKey, kid = 'k1') => {
  const h = b64({ alg: 'RS256', kid, typ: 'JWT' })
  const p = b64(claims)
  return `${h}.${p}.${sign('RSA-SHA256', Buffer.from(`${h}.${p}`), key).toString('base64url')}`
}
const t = Math.floor(Date.now() / 1000)

test('Clerk: issuer from publishable key; valid tokens accepted, forged/expired/foreign rejected', async () => {
  assert.equal(issuerFromPublishableKey(pk), ISS)
  const v = createClerkVerifier({ publishableKey: pk, authorizedParties: ['https://site.example'], fetchImpl })
  assert.deepEqual(await v.verify(jwt({ iss: ISS, sub: 'user_1', exp: t + 60, azp: 'https://site.example' })), { sub: 'user_1', email: null })
  const other = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
  assert.equal(await v.verify(jwt({ iss: ISS, sub: 'user_1', exp: t + 60 }, other)), null) // forged signature
  assert.equal(await v.verify(jwt({ iss: ISS, sub: 'user_1', exp: t - 60 })), null) // expired
  assert.equal(await v.verify(jwt({ iss: 'https://evil.example', sub: 'user_1', exp: t + 60 })), null) // other issuer
  assert.equal(await v.verify(jwt({ iss: ISS, sub: 'user_1', exp: t + 60, azp: 'https://evil.example' })), null) // other site
  assert.equal(await v.verify('not.a.jwt'), null)
})
