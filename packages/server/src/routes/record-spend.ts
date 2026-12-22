import { recordSpend } from '@freemium-guard/credit-policy'
import type { DatabasePort } from '@freemium-guard/shared'
import type { Hono, MiddlewareHandler } from 'hono'
import { internalError, validationError } from '../error.js'
import { RecordSpendBodySchema } from '../schemas.js'

export function registerRecordSpendRoute(
  app: Hono,
  db: DatabasePort,
  readAuth: MiddlewareHandler,
): void {
  app.post('/v1/record-spend', readAuth, async (c) => {
    const raw = await c.req.json().catch(() => null)
    const parsed = RecordSpendBodySchema.safeParse(raw)
    if (!parsed.success) return validationError(c, parsed.error)

    try {
      const result = await recordSpend({ db, ...parsed.data })
      return c.json(result)
    } catch (err) {
      return internalError(c, err)
    }
  })
}
