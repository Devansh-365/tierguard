/**
 * createServer: factory for the tierguard Hono HTTP API.
 *
 * Returns a Hono app with all routes registered.
 * No HTTP server is started: the caller chooses the runtime
 * (Node.js via @hono/node-server, Bun, Deno, or any WHATWG Fetch runtime).
 *
 * Usage:
 *   import { createServer } from '@tierguard/server'
 *   const app = createServer({ db, config, creditPolicy, apiKeys })
 */

import { createTierguard } from '@tierguard/core'
import type { CreditPolicyEngine, DatabasePort, TierguardConfig } from '@tierguard/shared'
import { createHasher } from '@tierguard/shared'
import { Hono } from 'hono'
import { requireRead, requireWrite } from './auth.js'
import { generateOpenApiSpec } from './openapi.js'
import { registerAccountsRoute } from './routes/accounts.js'
import { registerAppealsRoutes } from './routes/appeals.js'
import { registerChallengeRoute } from './routes/challenge.js'
import { registerClustersRoutes } from './routes/clusters.js'
import { registerEvaluateRoute } from './routes/evaluate.js'
import { registerGrantsRoutes } from './routes/grants.js'
import { registerGuardRoute } from './routes/guard.js'
import { registerHealthRoute } from './routes/health.js'
import { registerRecordSpendRoute } from './routes/record-spend.js'
import { registerSignalsRoute } from './routes/signals.js'
import { registerSweepRoute } from './routes/sweep.js'

export interface ApiKeys {
  /** Bearer tokens that allow read-only operations. */
  read: string[]
  /** Bearer tokens that allow write operations (and also read). */
  write: string[]
}

export interface ServerOptions {
  db: DatabasePort
  config: TierguardConfig
  creditPolicy: CreditPolicyEngine
  apiKeys: ApiKeys
}

/**
 * Creates and returns a Hono app with all tierguard routes registered.
 *
 * Routes:
 *   GET  /v1/health               (no auth)
 *   GET  /openapi.json             (no auth)
 *   POST /v1/evaluate              (read key)
 *   POST /v1/challenge             (read key)
 *   POST /v1/guard                 (read key)
 *   POST /v1/record-spend          (write key)
 *   POST /v1/signals               (write key)
 *   GET  /v1/accounts/:id          (read key, PII redacted)
 *   GET  /v1/clusters              (read key)
 *   GET  /v1/clusters/:id          (read key)
 *   POST /v1/clusters/:id/split    (write key)
 *   POST /v1/grants/:id/unfreeze   (write key)
 *   POST /v1/appeals               (write key)
 *   POST /v1/appeals/:id/resolve   (write key)
 *   POST /v1/sweep                 (write key)
 */
export function createServer(options: ServerOptions): Hono {
  const { db, config, creditPolicy, apiKeys } = options

  const hasher = createHasher(config.hmacSecret)
  const tg = createTierguard({ config, db, creditPolicy, hasher })

  const app = new Hono()

  const readAuth = requireRead(apiKeys.read, apiKeys.write)
  const writeAuth = requireWrite(apiKeys.write)

  // No-auth routes
  registerHealthRoute(app, db)
  app.get('/openapi.json', (c) => c.json(generateOpenApiSpec()))

  // Read routes
  registerEvaluateRoute(app, tg, readAuth)
  registerChallengeRoute(app, tg, readAuth)
  registerGuardRoute(app, db, readAuth)
  registerRecordSpendRoute(app, db, writeAuth)
  registerSignalsRoute(app, db, tg, hasher, writeAuth)
  registerAccountsRoute(app, db, readAuth)
  registerClustersRoutes(app, db, tg, readAuth, writeAuth)

  // GET /v1/config: read-only resolved config (secrets and connection strings redacted)
  app.get('/v1/config', readAuth, (c) => {
    // Allowlist: only policy values leave the server. Secrets, keys and connection
    // strings are never included, even if new config fields are added later.
    const { scoring, creditPolicy: credit } = config
    return c.json({
      appId: config.appId,
      mode: config.mode,
      twoPhase: config.twoPhase,
      retentionDays: config.retentionDays,
      scoring: {
        evaluateTimeoutMs: scoring.evaluateTimeoutMs,
        burstRateLimit: scoring.burstRateLimit,
        burstWindowSeconds: scoring.burstWindowSeconds,
        clusterCap: scoring.clusterCap,
      },
      creditPolicy: {
        clawbackHours: credit.clawbackHours,
        failureMode: credit.failureMode,
        defaultGrantAmount: credit.defaultGrantAmount,
        currency: credit.currency,
      },
    })
  })

  // Write routes
  registerGrantsRoutes(app, db, readAuth, writeAuth)
  registerAppealsRoutes(app, db, writeAuth)
  registerSweepRoute(app, db, creditPolicy, tg, writeAuth)

  return app
}
