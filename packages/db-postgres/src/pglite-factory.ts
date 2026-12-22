/**
 * PGlite-backed DatabasePort factory.
 *
 * PGlite (https://pglite.dev) is an in-process WASM Postgres that runs in
 * Node.js and browsers. It is used for tests and local dev without a
 * running Postgres server.
 *
 * Usage:
 *   const db = createPGliteDatabase()
 *   // Migrations run lazily on the first transaction() call.
 *   await db.transaction(async (tx) => { ... })
 *
 * Each call to createPGliteDatabase() creates a fresh in-memory database
 * (no shared state between instances). This is safe for parallel tests.
 */

import { PGlite } from '@electric-sql/pglite'
import type { DatabasePort, Tx } from '@freemium-guard/shared'
import { MIGRATION_002_STATEMENTS, SCHEMA_STATEMENTS, upcomingPartitionSql } from './migrations.js'
import type { QueryRunner } from './runner.js'
import { buildTx } from './tx.js'

export class PGliteDatabasePort implements DatabasePort {
  private migrated = false
  private migrating: Promise<void> | null = null

  constructor(private readonly pg: PGlite) {}

  async transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    // Ensure migrations have run before the first real transaction.
    if (!this.migrated) {
      if (!this.migrating) {
        this.migrating = this.runMigrations()
      }
      await this.migrating
      this.migrated = true
    }

    return this.pg.transaction(async (pgTx) => {
      const runner: QueryRunner = {
        query: async <R extends Record<string, unknown>>(
          sql: string,
          params?: unknown[],
        ): Promise<R[]> => {
          const result = await pgTx.query<R>(sql, params ?? [])
          return result.rows
        },
      }
      return fn(buildTx(runner))
    })
  }

  private async runMigrations(): Promise<void> {
    for (const stmt of SCHEMA_STATEMENTS) {
      await this.pg.exec(`${stmt};`)
    }
    // Create partitions for the current month and the next 2 months.
    for (const stmt of upcomingPartitionSql(3)) {
      await this.pg.exec(`${stmt};`)
    }
    // Migration 002: run_after column on fg_async_jobs.
    for (const stmt of MIGRATION_002_STATEMENTS) {
      await this.pg.exec(`${stmt};`)
    }
  }

  /** Closes the in-process database and frees its memory. Safe to call twice. */
  async end(): Promise<void> {
    if (!this.pg.closed) await this.pg.close()
  }

  /** Expose the underlying PGlite instance for advanced test use. */
  get raw(): PGlite {
    return this.pg
  }
}

/**
 * Create a fresh in-memory PGlite DatabasePort.
 * Migrations run lazily on the first transaction() call.
 *
 * Synchronous constructor: safe to call in Vitest beforeEach without await.
 */
export function createPGliteDatabase(): PGliteDatabasePort {
  const pg = new PGlite()
  return new PGliteDatabasePort(pg)
}
