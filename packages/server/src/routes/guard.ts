import { guard } from '@freemium-guard/credit-policy'
import type { DatabasePort } from '@freemium-guard/shared'
import type { Hono, MiddlewareHandler } from 'hono'
import { internalError, validationError } from '../error.js'
import { GuardBodySchema } from '../schemas.js'

export function registerGuardRoute(app: Hono, db: DatabasePort, readAuth: MiddlewareHandler): void {
  app.post('/v1/guard', readAuth, async (c) => {
    const raw = await c.req.json().catch(() => null)
    const parsed = GuardBodySchema.safeParse(raw)
    if (!parsed.success) return validationError(c, parsed.error)

    try {
      const result = await guard({ db, ...parsed.data })
      return c.json(result)
    } catch (err) {
      return internalError(c, err)
    }
  })
}
