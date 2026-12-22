import { createHmac, timingSafeEqual } from 'node:crypto'
import { ErrorCode, FreemiumGuardError } from '../errors/index.js'
import type { HashingPort, HmacKey } from '../ports/hashing.js'

/**
 * Create a versioned HMAC-SHA256 hash of a value.
 *
 * Returns the hex-encoded digest.
 * The key version is embedded in the hash format so callers can identify
 * which key was used: "v{version}:{hex_digest}"
 *
 * @example
 *   hmacHash('john@example.com', 'mysecret32chars', 1)
 *   // 'v1:a3f4...'
 */
export function hmacHash(value: string, secret: string, keyVersion: number): string {
  const digest = createHmac('sha256', secret).update(value, 'utf8').digest('hex')
  return `v${keyVersion}:${digest}`
}

/**
 * Verify that a raw value matches a stored versioned hash under a set of keys.
 *
 * Returns true if any key produces a matching hash.
 */
export function hmacVerify(value: string, storedHash: string, keys: HmacKey[]): boolean {
  for (const key of keys) {
    const candidate = hmacHash(value, key.secret, key.version)
    const a = Buffer.from(candidate)
    const b = Buffer.from(storedHash)
    if (a.length === b.length && timingSafeEqual(a, b)) return true
  }
  return false
}

/**
 * Concrete implementation of HashingPort using node:crypto.
 *
 * Keys are keyed by version number. At least one key must be provided.
 * The highest version number is used for new hashes.
 */
export class NodeCryptoHasher implements HashingPort {
  private readonly keys: Map<number, HmacKey>
  readonly activeKeyVersion: number

  constructor(keys: HmacKey[]) {
    if (keys.length === 0) {
      throw new FreemiumGuardError(
        ErrorCode.HMAC_KEY_NOT_FOUND,
        'At least one HMAC key must be provided',
      )
    }
    this.keys = new Map(keys.map((k) => [k.version, k]))
    this.activeKeyVersion = Math.max(...keys.map((k) => k.version))
  }

  hash(value: string, keyVersion: number): string {
    const key = this.keys.get(keyVersion)
    if (!key) {
      throw new FreemiumGuardError(
        ErrorCode.HMAC_KEY_NOT_FOUND,
        `HMAC key version ${keyVersion} not found`,
      )
    }
    return hmacHash(value, key.secret, keyVersion)
  }

  verify(value: string, storedHash: string): boolean {
    return hmacVerify(value, storedHash, Array.from(this.keys.values()))
  }
}

/**
 * Create a simple NodeCryptoHasher from a single secret string.
 * Convenience function for most deployments that use one key.
 */
export function createHasher(secret: string, keyVersion = 1): NodeCryptoHasher {
  return new NodeCryptoHasher([{ version: keyVersion, secret }])
}
