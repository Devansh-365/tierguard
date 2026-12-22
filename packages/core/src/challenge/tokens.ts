import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import type { DatabasePort } from '@freemium-guard/shared'
import { ErrorCode, FreemiumGuardError } from '@freemium-guard/shared'

/** Default challenge token TTL in seconds (10 minutes). */
const DEFAULT_EXPIRY_SECONDS = 600

/** Token prefix for anti-tamper challenge tokens. */
const TOKEN_PREFIX = 'fgch_v1'

/**
 * Compute the HMAC for a challenge token.
 * The HMAC covers: prefix + nonce + appId + expiresAt ISO string.
 */
function computeTokenHmac(nonce: string, appId: string, expiresAt: Date, secret: string): string {
  const payload = `${TOKEN_PREFIX}:${nonce}:${appId}:${expiresAt.toISOString()}`
  return createHmac('sha256', secret).update(payload, 'utf8').digest('base64url')
}

/**
 * Issue a server-signed challenge token (section 3.12).
 *
 * Token format: `fgch_v1.<nonce>.<hmac>`
 * - nonce: 16 cryptographically random bytes, base64url encoded
 * - hmac: HMAC-SHA256 over (prefix + nonce + appId + expiresAt) with hmacSecret
 *
 * The token is stored in the database for single-use enforcement.
 * The browser SDK embeds this token in the signup payload.
 */
export async function issueChallenge(
  appId: string,
  options: {
    db: DatabasePort
    hmacSecret: string
    expirySeconds?: number
  },
): Promise<string> {
  const { db, hmacSecret, expirySeconds = DEFAULT_EXPIRY_SECONDS } = options
  const nonce = randomBytes(16).toString('base64url')
  const expiresAt = new Date(Date.now() + expirySeconds * 1000)
  const hmac = computeTokenHmac(nonce, appId, expiresAt, hmacSecret)
  const token = `${TOKEN_PREFIX}.${nonce}.${hmac}`

  await db.transaction(async (tx) => {
    await tx.challengeTokens.insert({ appId, token, expiresAt })
  })

  return token
}

export interface VerifyChallengeResult {
  valid: boolean
  reason?: 'invalid_format' | 'invalid_hmac' | 'not_found' | 'expired' | 'replayed'
}

/**
 * Verify a challenge token (section 3.12).
 *
 * Checks:
 * 1. Token format matches `fgch_v1.<nonce>.<hmac>`
 * 2. HMAC is valid (tamper detection)
 * 3. Token exists in the database
 * 4. Token has not expired
 * 5. Token has not been consumed (single-use enforcement)
 *
 * On success, marks the token as consumed so it cannot be replayed.
 *
 * @throws FreemiumGuardError with CHALLENGE_TOKEN_REPLAYED if the token was already used
 */
export async function verifyChallenge(
  token: string,
  appId: string,
  options: {
    db: DatabasePort
    hmacSecret: string
  },
): Promise<VerifyChallengeResult> {
  const { db, hmacSecret } = options

  // Step 1: parse format
  const parts = token.split('.')
  if (parts.length !== 3 || parts[0] !== TOKEN_PREFIX) {
    return { valid: false, reason: 'invalid_format' }
  }

  const nonce = parts[1]!

  return db.transaction(async (tx) => {
    // Step 2: look up in database
    const record = await tx.challengeTokens.get(token)
    if (!record) {
      // Try HMAC verification anyway to distinguish bad format from unknown token
      return { valid: false, reason: 'not_found' }
    }

    // Step 3: check expiry before HMAC (so expired tokens return 'expired' not 'invalid_hmac')
    if (record.expiresAt < new Date()) {
      return { valid: false, reason: 'expired' }
    }

    // Step 4: verify HMAC using stored expiresAt (tamper detection)
    const expectedHmac = computeTokenHmac(nonce, appId, record.expiresAt, hmacSecret)
    const actualHmac = parts[2]!
    const actualBuf = Buffer.from(actualHmac)
    const expectedBuf = Buffer.from(expectedHmac)
    if (actualBuf.length !== expectedBuf.length || !timingSafeEqual(actualBuf, expectedBuf)) {
      return { valid: false, reason: 'invalid_hmac' }
    }

    // Step 5: single-use check
    if (record.consumedAt !== null) {
      throw new FreemiumGuardError(
        ErrorCode.CHALLENGE_TOKEN_REPLAYED,
        'Challenge token has already been used',
      )
    }

    // Mark as consumed
    const consumed = await tx.challengeTokens.consume(token)
    if (!consumed) {
      // Race condition: another concurrent request consumed it
      throw new FreemiumGuardError(
        ErrorCode.CHALLENGE_TOKEN_REPLAYED,
        'Challenge token has already been used',
      )
    }

    return { valid: true }
  })
}
