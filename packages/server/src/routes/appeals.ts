import { fileAppeal, resolveAppeal } from '@freemium-guard/credit-policy'
import type { DatabasePort } from '@freemium-guard/shared'
import type { Hono, MiddlewareHandler } from 'hono'
import { internalError, notFoundError, validationError } from '../error.js'
import { FileAppealBodySchema, ResolveAppealBodySchema } from '../schemas.js'

export function registerAppealsRoutes(
  app: Hono,
  db: DatabasePort,
  writeAuth: MiddlewareHandler,
): void {
  // POST /v1/appeals  (write key required)
  app.post('/v1/appeals', writeAuth, async (c) => {
    const raw = await c.req.json().catch(() => null)
    const parsed = FileAppealBodySchema.safeParse(raw)
    if (!parsed.success) return validationError(c, parsed.error)

    try {
      const { appId, accountId, grantId, reason } = parsed.data
      const result = await fileAppeal({ db, appId, accountId, grantId, reason })
      return c.json(result.appeal, 201)
    } catch (err) {
      return internalError(c, err)
    }
  })

  // POST /v1/appeals/:id/resolve  (write key required)
  app.post('/v1/appeals/:id/resolve', writeAuth, async (c) => {
    const appealId = c.req.param('id')
    const raw = await c.req.json().catch(() => null)
    const parsed = ResolveAppealBodySchema.safeParse(raw)
    if (!parsed.success) return validationError(c, parsed.error)

    try {
      const { outcome, reviewedBy, grantId } = parsed.data
      const result = await resolveAppeal({
        db,
        appealId,
        grantId,
        outcome,
        reviewedBy: reviewedBy ?? 'api',
      })
      return c.json(result)
    } catch (err) {
      if (err instanceof Error && err.message.toLowerCase().includes('not found')) {
        return notFoundError(c, 'Appeal')
      }
      return internalError(c, err)
    }
  })
}
