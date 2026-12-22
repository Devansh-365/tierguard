import type { DatabasePort } from '@freemium-guard/shared'
import type { Hono, MiddlewareHandler } from 'hono'
import { badRequestError, internalError, notFoundError } from '../error.js'

export function registerGrantsRoutes(
  app: Hono,
  db: DatabasePort,
  readAuth: MiddlewareHandler,
  writeAuth: MiddlewareHandler,
): void {
  // GET /v1/grants?accountId=<id or external id>&appId=<appId>
  app.get('/v1/grants', readAuth, async (c) => {
    const appId = c.req.query('appId') ?? 'default'
    const accountIdParam = c.req.query('accountId')

    if (!accountIdParam) {
      return badRequestError(c, 'MISSING_PARAM', 'accountId query param is required')
    }

    try {
      // Try as internal UUID first, then fall back to externalId
      let accountId: string | null = null
      await db.transaction(async (tx) => {
        // Check if it looks like a UUID (heuristic)
        const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
        if (uuidPattern.test(accountIdParam)) {
          const acct = await tx.accounts.getById(accountIdParam)
          if (acct) accountId = acct.id
        }
        if (!accountId) {
          const acct = await tx.accounts.getByExternalId(appId, accountIdParam)
          if (acct) accountId = acct.id
        }
      })

      if (!accountId) return notFoundError(c, 'Account')

      const grants = await db.transaction((tx) =>
        tx.grants.listForAccount(appId, accountId as string),
      )
      return c.json({ accountId, grants })
    } catch (err) {
      return internalError(c, err)
    }
  })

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
