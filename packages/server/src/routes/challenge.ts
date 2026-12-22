import type { FreemiumGuardInstance } from '@freemium-guard/core'
import type { Hono, MiddlewareHandler } from 'hono'
import { internalError, validationError } from '../error.js'
import { ChallengeBodySchema } from '../schemas.js'

export function registerChallengeRoute(
  app: Hono,
  fg: FreemiumGuardInstance,
  readAuth: MiddlewareHandler,
): void {
  app.post('/v1/challenge', readAuth, async (c) => {
    const raw = await c.req.json().catch(() => null)
    const parsed = ChallengeBodySchema.safeParse(raw)
    if (!parsed.success) return validationError(c, parsed.error)

    try {
      const token = await fg.issueChallenge(parsed.data.appId)
      return c.json({ token })
    } catch (err) {
      return internalError(c, err)
    }
  })
}
