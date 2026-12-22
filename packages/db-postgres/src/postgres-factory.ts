/**
 * Real Postgres DatabasePort factory (uses the `postgres` npm package).
 *
 * Compatible with PgBouncer transaction mode:
 * - {prepare: false}: no named prepared statements
 * - pg_advisory_xact_lock only (transaction-scoped, never session-scoped)
 * - No LISTEN/NOTIFY
 * - Per-transaction SET LOCAL statement_timeout
 *
 * Usage:
 *   const db = createPostgresDatabase(process.env.DATABASE_URL!)
 *   await db.transaction(async (tx) => { ... })
 *
 * Run migrations separately:
 *   import { migrate } from '@freemium-guard/db-postgres'
 *   await migrate(process.env.DATABASE_URL!)
 */

import type { DatabasePort, Tx } from '@freemium-guard/shared'
import postgres from 'postgres'
import type { QueryRunner } from './runner.js'
import { buildTx } from './tx.js'

export interface PostgresDatabaseOptions {
  /**
   * Statement timeout for each transaction in milliseconds.
   * Applied via SET LOCAL statement_timeout at the start of each transaction.
   * Set to 0 to disable. Default: 200ms (plan 3.6 hard timeout).
   */
  statementTimeoutMs?: number
  /**
   * Max connections in the pool. Default: postgres package default (10).
   */
  max?: number
}

export class PostgresDatabasePort implements DatabasePort {
  private readonly statementTimeoutMs: number

  constructor(
    private readonly sql: postgres.Sql,
    options?: PostgresDatabaseOptions,
  ) {
    const timeout = options?.statementTimeoutMs ?? 200
    if (options?.statementTimeoutMs !== undefined) {
      if (
        !Number.isFinite(timeout) ||
        !Number.isInteger(timeout) ||
        (timeout !== 0 && (timeout < 1 || timeout > 60000))
      ) {
        throw new RangeError(
          `statementTimeoutMs must be 0 (disabled) or an integer from 1 to 60000, got ${timeout}`,
        )
      }
    }
    this.statementTimeoutMs = timeout
  }

  async transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    // The postgres package's begin() returns Promise<UnwrapPromiseArray<T>>.
    // Cast to Promise<T> since we control the callback's return type.
    const result = await this.sql.begin(async (pgTx) => {
      // Set per-transaction statement timeout (plan 3.6, CR2 patch 2).
      // This aborts any single runaway statement and releases advisory locks.
      // Using unsafe to avoid parameterization issues with SET LOCAL.
      if (this.statementTimeoutMs > 0) {
        await pgTx.unsafe(`SET LOCAL statement_timeout = '${this.statementTimeoutMs}ms'`)
      }

      const runner: QueryRunner = {
        query: async <R extends Record<string, unknown>>(
          sql: string,
          params?: unknown[],
        ): Promise<R[]> => {
          // Cast params through unknown to satisfy the postgres package's ParameterOrJSON type.
          // All values we pass are postgres-compatible (strings, numbers, booleans, null, Date, arrays).
          const safeParams = (params ?? []) as unknown as Parameters<typeof pgTx.unsafe>[1]
          const rows = await pgTx.unsafe(sql, safeParams)
          return rows as unknown as R[]
        },
      }
      return fn(buildTx(runner))
    })
    return result as T
  }

  /** Close all connections in the pool. */
  async end(): Promise<void> {
    await this.sql.end()
  }
}

/**
 * Create a DatabasePort backed by a real Postgres connection.
 *
 * @param connectionString - postgres:// URL (direct, not PgBouncer pooler)
 *   For runtime (behind PgBouncer), use the transaction-mode pooler URL.
 *   Both work because we set prepare: false and use only transaction-scoped locks.
 * @param options - Optional configuration overrides.
 */
export function createPostgresDatabase(
  connectionString: string,
  options?: PostgresDatabaseOptions,
): PostgresDatabasePort {
  const sql = postgres(connectionString, {
    prepare: false, // Required for PgBouncer transaction mode
    max: options?.max,
    // Suppress Postgres NOTICE messages (e.g. "table already exists, skipping").
    // These are informational only and clutter stdout during migrations/startup.
    onnotice: () => {},
    // No transform: our mappers handle snake_case -> camelCase conversion.
  })
  return new PostgresDatabasePort(sql, options)
}
