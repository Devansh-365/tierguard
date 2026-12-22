/**
 * Shared helpers for integration tests.
 */

import { createFreemiumGuard } from '@freemium-guard/core'
import { createCreditPolicy } from '@freemium-guard/credit-policy'
import {
  createPGliteDatabase,
  createPostgresDatabase,
  createTestDatabase,
  dropTestDatabase,
} from '@freemium-guard/db-postgres'
import { PostgresQueue } from '@freemium-guard/queue'
import type { DatabasePort, FreemiumGuardConfig } from '@freemium-guard/shared'
import { createHasher, resolveConfig } from '@freemium-guard/shared'

export const TEST_APP_ID = 'integration-test'
export const TEST_HMAC_SECRET = 'a'.repeat(64) // 64-char hex for tests

export function makeConfig(): FreemiumGuardConfig {
  return resolveConfig({
    appId: TEST_APP_ID,
    hmacSecret: TEST_HMAC_SECRET,
    mode: 'enforce',
    twoPhase: false,
    scoring: {
      burstRateLimit: 10,
      burstWindowSeconds: 60,
      clusterCap: 50,
    },
    creditPolicy: {
      defaultGrantAmount: 100,
      clawbackHours: 48,
      failureMode: 'open',
    },
  })
}

export function makeTwoPhaseConfig(): FreemiumGuardConfig {
  return resolveConfig({
    appId: TEST_APP_ID,
    hmacSecret: TEST_HMAC_SECRET,
    mode: 'enforce',
    twoPhase: true,
  })
}

export function makeGuard(db: DatabasePort, overrideConfig?: FreemiumGuardConfig) {
  const config = overrideConfig ?? makeConfig()
  const creditPolicy = createCreditPolicy(config.creditPolicy)
  const hasher = createHasher(TEST_HMAC_SECRET)
  return {
    fg: createFreemiumGuard({ config, db, creditPolicy, hasher }),
    config,
    creditPolicy,
    hasher,
  }
}

/** Create a fresh PGlite database for a single test. */
export function makePGliteDb(): DatabasePort {
  return createPGliteDatabase()
}

/**
 * Create a real Postgres database for a single test run.
 * Returns null when DATABASE_URL is not set.
 *
 * Creates a fresh, isolated database (fgtest_<timestamp>_<rand>) then
 * migrates it. The returned end() drops the database as well, so running
 * the test suite twice in a row always starts from a clean slate.
 */
export async function makePostgresDb(): Promise<{
  db: DatabasePort
  end: () => Promise<void>
} | null> {
  const baseUrl = process.env.DATABASE_URL
  if (!baseUrl) return null

  const { dbName, testUrl } = await createTestDatabase(baseUrl)
  const pgDb = createPostgresDatabase(testUrl, { statementTimeoutMs: 0 })
  return {
    db: pgDb,
    end: async () => {
      await pgDb.end()
      await dropTestDatabase(baseUrl, dbName)
    },
  }
}

/** Make a simple queue backed by the given db. */
export function makeQueue(
  db: DatabasePort,
  handlers: ConstructorParameters<typeof PostgresQueue>[0]['handlers'],
) {
  return new PostgresQueue({ db, handlers, appId: TEST_APP_ID, backoffBase: 0 })
}

/** Sleep helper. */
export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}
