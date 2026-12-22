import { randomBytes } from 'node:crypto'
import { createFreemiumGuard } from '@freemium-guard/core'
import { createCreditPolicy } from '@freemium-guard/credit-policy'
import { createHasher, resolveConfig } from '@freemium-guard/shared'
import { db } from './db'

let _fg: ReturnType<typeof createFreemiumGuard> | null = null

/**
 * Returns the shared FreemiumGuardInstance for direct use in demo routes.
 *
 * Always call `await authReady` from lib/auth before calling this so that
 * requireSecret() has stored FG_HMAC_SECRET into process.env, ensuring the
 * same HMAC key is used here as in the Better Auth adapter.
 */
export function getFg(): ReturnType<typeof createFreemiumGuard> {
  if (!_fg) {
    const secret = process.env.FG_HMAC_SECRET ?? randomBytes(32).toString('hex')
    const config = resolveConfig({ hmacSecret: secret, appId: 'demo', mode: 'shadow' })
    const hasher = createHasher(secret)
    const creditPolicy = createCreditPolicy(config.creditPolicy)
    _fg = createFreemiumGuard({ config, db, creditPolicy, hasher })
  }
  return _fg
}
