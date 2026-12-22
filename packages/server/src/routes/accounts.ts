import type { Account, DatabasePort } from '@freemium-guard/shared'
import type { Hono, MiddlewareHandler } from 'hono'
import { internalError, notFoundError } from '../error.js'

/** Account fields returned by the API. PII hashes (emailNormHash, phoneHash) are omitted. */
type RedactedAccount = Omit<Account, 'emailNormHash' | 'phoneHash'>

function redactAccount(account: Account): RedactedAccount {
  const { emailNormHash: _e, phoneHash: _p, ...rest } = account
  return rest
}

export function registerAccountsRoute(
  app: Hono,
  db: DatabasePort,
  readAuth: MiddlewareHandler,
): void {
  app.get('/v1/accounts/:id', readAuth, async (c) => {
    const id = c.req.param('id')

    try {
      const account = await db.transaction((tx) => tx.accounts.getById(id))
      if (!account) return notFoundError(c, 'Account')
      return c.json(redactAccount(account))
    } catch (err) {
      return internalError(c, err)
    }
  })
}
