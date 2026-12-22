/**
 * tierguard-server: standalone HTTP server entry point.
 *
 * Environment variables:
 *   DATABASE_URL          (required) Postgres connection string.
 *   TIERGUARD_HMAC_SECRET (required) HMAC secret for PII hashing. Generate with:
 *                                    openssl rand -hex 32
 *   TIERGUARD_API_KEYS    JSON: {"read":["key1"],"write":["key2"]}
 *   TIERGUARD_READ_KEY    One read key. Use with TIERGUARD_WRITE_KEY instead of
 *   TIERGUARD_WRITE_KEY   TIERGUARD_API_KEYS (one-click deploys generate these two).
 *                         Set TIERGUARD_API_KEYS, or both single keys, or all three.
 *   TIERGUARD_APP_ID      (optional) App identifier. Default: 'default'
 *   TIERGUARD_MODE        (optional) 'shadow' | 'enforce'. Default: 'shadow'
 *   PORT                  (optional) HTTP port. Default: 3000
 *
 * Usage:
 *   npx tierguard-server
 *   # or after npm install -g @tierguard/server:
 *   tierguard-server
 */

import { serve } from '@hono/node-server'
import { createCreditPolicy } from '@tierguard/credit-policy'
import { createPostgresDatabase, migrate } from '@tierguard/db-postgres'
import { resolveConfig } from '@tierguard/shared'
import { resolveApiKeys } from './env.js'
import { createServer } from './server.js'

function requireEnv(key: string): string {
  const val = process.env[key]
  if (!val) {
    console.error(`Error: environment variable ${key} is required`)
    process.exit(1)
  }
  return val
}

async function main(): Promise<void> {
  const databaseUrl = requireEnv('DATABASE_URL')
  const hmacSecret = requireEnv('TIERGUARD_HMAC_SECRET')
  const appId = process.env['TIERGUARD_APP_ID'] ?? 'default'
  const mode = (process.env['TIERGUARD_MODE'] ?? 'shadow') as 'shadow' | 'enforce'
  const port = parseInt(process.env['PORT'] ?? '3000', 10)

  const apiKeys = resolveApiKeys(process.env)

  // Run migrations before starting
  try {
    await migrate(databaseUrl)
    console.log('Migrations complete')
  } catch (err) {
    console.error('Migration failed:', err)
    process.exit(1)
  }

  const db = createPostgresDatabase(databaseUrl)

  // Resolve config fills all defaults and validates
  const config = resolveConfig({ hmacSecret, appId, databaseUrl, mode })

  // Credit policy: use library defaults derived from resolved config
  const creditPolicy = createCreditPolicy(config.creditPolicy)

  const app = createServer({ db, config, creditPolicy, apiKeys })

  serve({ fetch: app.fetch, port }, (info) => {
    console.log(`tierguard-server listening on http://localhost:${info.port}`)
    console.log(`OpenAPI spec: http://localhost:${info.port}/openapi.json`)
    console.log(`Mode: ${mode}  App: ${appId}`)
  })
}

main().catch((err: unknown) => {
  console.error('Fatal error:', err)
  process.exit(1)
})
