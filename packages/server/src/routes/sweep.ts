import type { TierguardInstance } from '@tierguard/core'
import { releaseDueGrants, runClawbacks } from '@tierguard/credit-policy'
import type { CreditPolicyEngine, DatabasePort } from '@tierguard/shared'
import type { Hono, MiddlewareHandler } from 'hono'
import { internalError, validationError } from '../error.js'
import { SweepBodySchema } from '../schemas.js'

export function registerSweepRoute(
  app: Hono,
  db: DatabasePort,
  _creditPolicy: CreditPolicyEngine,
  tg: TierguardInstance,
  writeAuth: MiddlewareHandler,
): void {
  /**
   * POST /v1/sweep  (write key required)
   *
   * Runs a lightweight maintenance sweep:
   *   1. Release delayed grants whose release_at has passed.
   *   2. Process 48-hour automatic clawbacks for frozen grants with no pending appeal.
   *   3. Re-check fresh cluster merges (< 15 minutes old) for false positives.
   */
  app.post('/v1/sweep', writeAuth, async (c) => {
    const raw = await c.req.json().catch(() => null)
    const parsed = SweepBodySchema.safeParse(raw ?? {})
    if (!parsed.success) return validationError(c, parsed.error)

    const { appId } = parsed.data
    const startedAt = new Date()

    try {
      const [releaseResult, clawbackResult, recheckedCount] = await Promise.all([
        releaseDueGrants({ db, appId }),
        runClawbacks({ db, appId }),
        tg.recheckMerges(),
      ])

      return c.json({
        releasedGrants: releaseResult.releasedCount,
        clawedBackGrants: clawbackResult.clawedBackCount,
        recheckedMerges: recheckedCount,
        completedAt: startedAt.toISOString(),
      })
    } catch (err) {
      return internalError(c, err)
    }
  })
}
