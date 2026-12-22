/**
 * A versioned HMAC key used to hash PII fields.
 * Keys are stored in tg_hmac_keys; the active version is used for new hashes.
 * Retired versions are kept for read-only re-hashing during rotation.
 */
export interface HmacKey {
  readonly version: number
  readonly secret: string
}

/**
 * HashingPort: versioned HMAC hashing abstraction.
 * The concrete implementation in packages/shared/utils/hmac.ts uses node:crypto.
 */
export interface HashingPort {
  /**
   * Hash a value with the given key version.
   * Returns a hex string of the HMAC-SHA256 digest.
   */
  hash(value: string, keyVersion: number): string

  /**
   * Verify that a raw value matches a stored hash under any active key version.
   * Used during key rotation to find the matching key.
   */
  verify(value: string, hash: string): boolean

  /** Current active key version for new hashes. */
  readonly activeKeyVersion: number
}
