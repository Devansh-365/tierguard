import type { FreemiumGuardInstance } from '@freemium-guard/core'
import type { Hono, MiddlewareHandler } from 'hono'
import { internalError, validationError } from '../error.js'
import { EvaluateBodySchema } from '../schemas.js'

export function registerEvaluateRoute(
  app: Hono,
  fg: FreemiumGuardInstance,
  readAuth: MiddlewareHandler,
): void {
  app.post('/v1/evaluate', readAuth, async (c) => {
    const raw = await c.req.json().catch(() => null)
    const parsed = EvaluateBodySchema.safeParse(raw)
    if (!parsed.success) return validationError(c, parsed.error)

    try {
      const result = await fg.evaluate(parsed.data)
      return c.json(result)
    } catch (err) {
      return internalError(c, err)
    }
  })
}
