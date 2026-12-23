import type { TierguardInstance } from '@tierguard/core'
import type { DatabasePort, HashingPort, VerifiedSignalInput } from '@tierguard/shared'
import { normalizeEmail, normalizePhone } from '@tierguard/shared'
import type { Hono, MiddlewareHandler } from 'hono'
import { internalError, notFoundError, validationError } from '../error.js'
import { type LateSignalBody, LateSignalsBodySchema } from '../schemas.js'

/**
 * Turn a raw late clue into the same normalised value evaluate() and the adapters hash,
 * so a phone sent here matches a phone sent at sign-up. Returns null when it can't be parsed.
 */
function normaliseValue(signal: LateSignalBody): string | null {
  switch (signal.type) {
    case 'phone':
      return normalizePhone(signal.value)
    case 'email_norm':
      return normalizeEmail(signal.value)
    case 'oauth_sub':
      // Same shape the auth adapters use: "<provider>:<sub>"
      return /^[^:\s]+:\S+$/.test(signal.value) ? signal.value : null
    case 'card_fingerprint':
      return signal.value.trim() || null
  }
}

/**
 * POST /v1/signals (write key)
 *
 * Records clues that arrive after sign-up (a card added at checkout, a phone verified by OTP)
 * and re-scores the account's group. Raw values are hashed here and never stored.
 */
export function registerSignalsRoute(
  app: Hono,
  db: DatabasePort,
  tg: TierguardInstance,
  hasher: HashingPort,
  writeAuth: MiddlewareHandler,
): void {
  app.post('/v1/signals', writeAuth, async (c) => {
    const raw = await c.req.json().catch(() => null)
    const parsed = LateSignalsBodySchema.safeParse(raw)
    if (!parsed.success) return validationError(c, parsed.error)

    const keyVersion = hasher.activeKeyVersion
    const signals: VerifiedSignalInput[] = []
    for (const [i, signal] of parsed.data.signals.entries()) {
      const value = normaliseValue(signal)
      if (!value) {
        return c.json(
          {
            error: {
              code: 'VALIDATION_ERROR',
              message: `signals[${i}].value is not a valid ${signal.type}`,
            },
          },
          422,
        )
      }
      signals.push({
        signalType: signal.type,
        valueHash: hasher.hash(value, keyVersion),
        hmacKeyVersion: keyVersion,
        linkable: true,
      })
    }

    try {
      // The account must exist in this app, or the clue would be filed under the wrong tenant.
      const account = await db.transaction((tx) => tx.accounts.getById(parsed.data.accountId))
      if (!account || account.appId !== parsed.data.appId) return notFoundError(c, 'Account')

      const result = await tg.recordVerifiedSignals({
        appId: parsed.data.appId,
        accountId: parsed.data.accountId,
        signals,
      })
      return c.json(result)
    } catch (err) {
      return internalError(c, err)
    }
  })
}
