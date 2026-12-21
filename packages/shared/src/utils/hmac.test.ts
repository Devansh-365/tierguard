import { describe, expect, it } from 'vitest'
import { ErrorCode, FreemiumGuardError } from '../errors/index.js'
import { createHasher, hmacHash, hmacVerify, NodeCryptoHasher } from './hmac.js'

const SECRET = 'test-secret-32-characters-padded!!!'
const KEY_VERSION = 1

describe('hmacHash', () => {
  it('returns a versioned hex string', () => {
    const result = hmacHash('john@example.com', SECRET, KEY_VERSION)
    expect(result).toMatch(/^v1:[0-9a-f]{64}$/)
  })

  it('is deterministic for the same input', () => {
    const a = hmacHash('test@example.com', SECRET, 1)
    const b = hmacHash('test@example.com', SECRET, 1)
    expect(a).toBe(b)
  })

  it('differs for different values', () => {
    const a = hmacHash('a@example.com', SECRET, 1)
    const b = hmacHash('b@example.com', SECRET, 1)
    expect(a).not.toBe(b)
  })

  it('differs for different key versions', () => {
    const a = hmacHash('test@example.com', SECRET, 1)
    const b = hmacHash('test@example.com', SECRET, 2)
    expect(a).not.toBe(b)
  })
})

describe('hmacVerify', () => {
  it('returns true when the hash matches', () => {
    const hash = hmacHash('test', SECRET, 1)
    expect(hmacVerify('test', hash, [{ version: 1, secret: SECRET }])).toBe(true)
  })

  it('returns false when hash does not match', () => {
    expect(hmacVerify('wrong', 'v1:abc', [{ version: 1, secret: SECRET }])).toBe(false)
  })

  it('verifies across multiple key versions', () => {
    const hash = hmacHash('test', 'old-secret-padded-to-32-chars!!!', 1)
    expect(
      hmacVerify('test', hash, [
        { version: 1, secret: 'old-secret-padded-to-32-chars!!!' },
        { version: 2, secret: SECRET },
      ]),
    ).toBe(true)
  })
})

describe('NodeCryptoHasher', () => {
  it('uses the highest key version as activeKeyVersion', () => {
    const hasher = new NodeCryptoHasher([
      { version: 1, secret: SECRET },
      { version: 2, secret: SECRET + '2' },
    ])
    expect(hasher.activeKeyVersion).toBe(2)
  })

  it('hash() produces consistent results', () => {
    const hasher = createHasher(SECRET, 1)
    expect(hasher.hash('hello', 1)).toBe(hasher.hash('hello', 1))
  })

  it('verify() returns true for the matching value', () => {
    const hasher = createHasher(SECRET, 1)
    const h = hasher.hash('world', 1)
    expect(hasher.verify('world', h)).toBe(true)
  })

  it('throws FreemiumGuardError for unknown key version', () => {
    const hasher = createHasher(SECRET, 1)
    expect(() => hasher.hash('x', 99)).toThrow(FreemiumGuardError)
  })

  it('throws when constructed with no keys', () => {
    expect(() => new NodeCryptoHasher([])).toThrow(FreemiumGuardError)
  })
})
