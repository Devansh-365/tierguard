/**
 * Test fixtures for freemium-guard.
 *
 * Rules:
 * - No real PII. All emails, phones, and IPs are clearly synthetic.
 * - Magic test emails trigger deterministic scoring behavior in tests.
 * - All hashes are pre-computed deterministic strings, not real HMAC values.
 */

export const MAGIC_APP_ID = 'test-app'

/**
 * Magic test email addresses.
 * These are invalid domain names that cannot be real emails.
 * Use them in tests to avoid accidental PII.
 */
export const MAGIC_EMAILS = {
  /** Scores in the 'allow' tier (score 0-39). */
  ALLOW: 'allow@fg.test',
  /** Scores in the 'allow_reduced' tier (score 40-59). */
  ALLOW_REDUCED: 'reduced@fg.test',
  /** Scores in the 'step_up' tier (score 60-79). */
  STEP_UP: 'stepup@fg.test',
  /** Scores in the 'hold' tier (score 80-89). */
  HOLD: 'hold@fg.test',
  /** Scores in the 'deny' tier (score 90-100). */
  DENY: 'deny@fg.test',
  /** Used for idempotency tests. */
  IDEM: 'idem@fg.test',
  /** Used for cluster merge tests. */
  CLUSTER_A: 'cluster-a@fg.test',
  CLUSTER_B: 'cluster-b@fg.test',
} as const

/**
 * Magic test phone numbers (not real E.164 numbers).
 */
export const MAGIC_PHONES = {
  VALID: '+919000000001',
  VALID_2: '+919000000002',
  INVALID: '+990',
} as const

/**
 * Magic test IPs (TEST-NET per RFC 5737 / RFC 3849).
 */
export const MAGIC_IPS = {
  V4_1: '192.0.2.1',
  V4_2: '192.0.2.2',
  V6_1: '2001:db8::1',
  V6_2: '2001:db8::2',
} as const

/**
 * Create a deterministic fake hash for a test value.
 * Returns a fake hex string prefixed with 'v1:test:' so it cannot be confused
 * with a real HMAC output.
 */
export function makeMagicHash(value: string): string {
  // Simple deterministic hash for test use - NOT cryptographically secure
  let h = 0
  for (let i = 0; i < value.length; i++) {
    h = (Math.imul(31, h) + (value.codePointAt(i) ?? 0)) >>> 0
  }
  return `v1:test:${h.toString(16).padStart(8, '0')}${Buffer.from(value).toString('hex').slice(0, 32)}`
}

/** A fixed HMAC secret for use in tests. 32 bytes of zeroes encoded as hex. */
export const TEST_HMAC_SECRET = '0'.repeat(64)

/** A test database URL for PGlite-based integration tests. */
export const TEST_DATABASE_URL = 'memory://'
