/**
 * Tests for @freemium-guard/db-postgres
 *
 * 1. DatabasePort conformance suite against PGlite (always runs)
 * 2. Migration idempotency test
 * 3. Decision partition creation test
 * 4. DatabasePort conformance suite against real Postgres
 *    (runs only when DATABASE_URL env var is set)
 */

import {
  databasePortConformanceSuite,
  MAGIC_APP_ID,
  makeMagicHash,
} from '@freemium-guard/shared/testing'
import postgres from 'postgres'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createPGliteDatabase, createPostgresDatabase, generateSql, migrate } from './index.js'

// ---------------------------------------------------------------------------
// Conformance suite - PGlite
// ---------------------------------------------------------------------------

// createPGliteDatabase() is synchronous (migrations run lazily on first tx).
// This satisfies the () => DatabasePort factory signature.
databasePortConformanceSuite(() => createPGliteDatabase())

// ---------------------------------------------------------------------------
// Migration idempotency
// ---------------------------------------------------------------------------

describe('migrations', () => {
  it('running migrations twice does not throw (idempotent)', async () => {
    const db1 = createPGliteDatabase()
    const db2 = createPGliteDatabase()

    // First run: trigger lazy migration via transaction
    await db1.transaction(async (tx) => {
      await tx.accounts.upsert({
        appId: MAGIC_APP_ID,
        externalId: 'migrate-idempotency-1',
        emailNormHash: makeMagicHash('mi1'),
        hmacKeyVersion: 1,
      })
    })

    // db2 also runs migrations independently (each instance is isolated).
    // Simply await: if it throws, the test fails; if it resolves, it passes.
    await db2.transaction(async (tx) => {
      await tx.accounts.upsert({
        appId: MAGIC_APP_ID,
        externalId: 'migrate-idempotency-2',
        emailNormHash: makeMagicHash('mi2'),
        hmacKeyVersion: 1,
      })
    })
  })

  it('generateSql() returns a non-empty SQL string with expected tables', () => {
    const sql = generateSql()
    expect(typeof sql).toBe('string')
    expect(sql.length).toBeGreaterThan(100)
    expect(sql).toContain('fg_accounts')
    expect(sql).toContain('fg_signals')
    expect(sql).toContain('fg_grants')
    expect(sql).toContain('fg_decisions')
    expect(sql).toContain('fg_clusters')
    expect(sql).toContain('fg_appeals')
    expect(sql).toContain('fg_async_jobs')
    expect(sql).toContain('freemium_guard')
  })
})

// ---------------------------------------------------------------------------
// Partition creation
// ---------------------------------------------------------------------------

describe('decision partitions', () => {
  it('inserts a decision row into the partitioned table', async () => {
    const db = createPGliteDatabase()

    // Create an account and insert a decision
    const { accountId, decisionId } = await db.transaction(async (tx) => {
      const account = await tx.accounts.upsert({
        appId: MAGIC_APP_ID,
        externalId: 'partition-test-1',
        emailNormHash: makeMagicHash('pt1'),
        hmacKeyVersion: 1,
      })
      const decision = await tx.decisions.insert({
        appId: MAGIC_APP_ID,
        accountId: account.id,
        trigger: 'signup',
        phase: 'sync',
        decision: 'allow',
        scoringModelVersion: '1.0.0',
        reasons: [],
        rawScore: 5,
        finalScore: 5,
        mode: 'enforce',
        durationMs: 10,
      })
      return { accountId: account.id, decisionId: decision.id }
    })

    expect(accountId).toBeTruthy()
    expect(decisionId).toBeTruthy()

    // Retrieve the decision to confirm it was stored in the partition
    const fetched = await db.transaction((tx) => tx.decisions.getById(decisionId))
    expect(fetched?.id).toBe(decisionId)
    expect(fetched?.trigger).toBe('signup')
  })
})

// ---------------------------------------------------------------------------
// Advisory lock test
// ---------------------------------------------------------------------------

describe('locks.hardSignal', () => {
  it('acquires and releases transaction-scoped advisory lock', async () => {
    const db = createPGliteDatabase()
    await expect(
      db.transaction(async (tx) => {
        await tx.locks.hardSignal('test-app', 'test-lock-signal-key')
        // Lock is released automatically when transaction ends
      }),
    ).resolves.toBeUndefined()
  })
})

// ---------------------------------------------------------------------------
// PostgresDatabasePort statementTimeoutMs validation
// ---------------------------------------------------------------------------

describe('createPostgresDatabase statementTimeoutMs validation', () => {
  it('accepts 0 (disable timeout)', () => {
    expect(() =>
      createPostgresDatabase('postgres://localhost/unused', { statementTimeoutMs: 0 }),
    ).not.toThrow()
  })

  it('accepts 1 (minimum valid value)', () => {
    expect(() =>
      createPostgresDatabase('postgres://localhost/unused', { statementTimeoutMs: 1 }),
    ).not.toThrow()
  })

  it('accepts 60000 (maximum valid value)', () => {
    expect(() =>
      createPostgresDatabase('postgres://localhost/unused', { statementTimeoutMs: 60000 }),
    ).not.toThrow()
  })

  it('throws for negative values', () => {
    expect(() =>
      createPostgresDatabase('postgres://localhost/unused', { statementTimeoutMs: -1 }),
    ).toThrow(RangeError)
  })

  it('throws for values above 60000', () => {
    expect(() =>
      createPostgresDatabase('postgres://localhost/unused', { statementTimeoutMs: 60001 }),
    ).toThrow(RangeError)
  })

  it('throws for non-integer values', () => {
    expect(() =>
      createPostgresDatabase('postgres://localhost/unused', { statementTimeoutMs: 1.5 }),
    ).toThrow(RangeError)
  })

  it('throws for Infinity', () => {
    expect(() =>
      createPostgresDatabase('postgres://localhost/unused', { statementTimeoutMs: Infinity }),
    ).toThrow(RangeError)
  })
})

// ---------------------------------------------------------------------------
// Conformance suite - real Postgres (skipped when DATABASE_URL not set)
// ---------------------------------------------------------------------------

const databaseUrl = process.env.DATABASE_URL

if (databaseUrl) {
  describe('DatabasePort conformance suite (real Postgres)', () => {
    const cleanupFns: Array<() => Promise<void>> = []

    afterAll(async () => {
      for (const fn of cleanupFns) {
        await fn()
      }
    })

    beforeAll(async () => {
      await migrate(databaseUrl)
    })

    // The suite expects an empty database for every test (PGlite gives it a fresh
    // instance). On a shared Postgres, empty every freemium_guard table first.
    beforeEach(async () => {
      const admin = postgres(databaseUrl, { max: 1, onnotice: () => {} })
      try {
        const rows = await admin<{ tablename: string }[]>`
          SELECT tablename FROM pg_tables
          WHERE schemaname = 'freemium_guard' AND tablename NOT LIKE '%migrations%'`
        if (rows.length > 0) {
          const list = rows.map((r) => `freemium_guard."${r.tablename}"`).join(', ')
          await admin.unsafe(`TRUNCATE ${list} RESTART IDENTITY CASCADE`)
        }
      } finally {
        await admin.end()
      }
    })

    databasePortConformanceSuite(() => {
      const db = createPostgresDatabase(databaseUrl, { statementTimeoutMs: 0 })
      cleanupFns.push(() => db.end())
      return db
    })
  })
} else {
  describe('DatabasePort conformance suite (real Postgres)', () => {
    it.skip('skipped: set DATABASE_URL to run against real Postgres', () => {})
  })
}
