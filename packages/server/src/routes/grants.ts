import type { DatabasePort } from '@freemium-guard/shared'
import type { Hono, MiddlewareHandler } from 'hono'
import { internalError, notFoundError } from '../error.js'

export function registerGrantsRoutes(
  app: Hono,
  db: DatabasePort,
  writeAuth: MiddlewareHandler,
): void {
  // POST /v1/grants/:id/unfreeze  (write key required)
  app.post('/v1/grants/:id/unfreeze', writeAuth, async (c) => {
    const grantId = c.req.param('id')

    try {
      await db.transaction(async (tx) => {
        const grant = await tx.grants.getById(grantId)
        if (!grant) throw new Error('NOT_FOUND')
        await tx.grants.unfreeze(grantId)
      })
      return c.json({ unfrozen: true, grantId })
    } catch (err) {
      if (err instanceof Error && err.message === 'NOT_FOUND') {
        return notFoundError(c, 'Grant')
      }
      return internalError(c, err)
    }
  })
}
