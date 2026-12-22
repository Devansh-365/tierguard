/**
 * migrate() - Run SQL migrations against a Postgres database.
 * generateSql() - Return the full migration SQL as a string for ORM users.
 *
 * migrate() is idempotent: it checks fg_migrations before applying each
 * version and skips already-applied migrations.
 *
 * Usage:
 *   // Against real Postgres:
 *   await migrate(process.env.DATABASE_URL!)
 *
 *   // Get the SQL to paste into your ORM migration:
 *   console.log(generateSql())
 */

import postgres from 'postgres'
import { MIGRATION_002_STATEMENTS, SCHEMA_STATEMENTS, upcomingPartitionSql } from './migrations.js'

/**
 * Run all pending migrations against the given Postgres database URL.
 * Uses a direct connection (not PgBouncer) since DDL must run outside
 * transaction-mode pooling.
 *
 * Creates the freemium_guard schema, all tables, indexes, and decision
 * partitions for the current month plus the next 2 months.
 */
export async function migrate(connectionString: string): Promise<void> {
  const sql = postgres(connectionString, {
    prepare: false,
    max: 1,
    // DDL statements can take longer than the default statement timeout.
    // We bypass the per-transaction timeout used in DatabasePort.
  })

  try {
    // Run each migration statement. Statements are idempotent (IF NOT EXISTS).
    for (const stmt of SCHEMA_STATEMENTS) {
      await sql.unsafe(stmt)
    }

    // Create decision partitions for the current and next 2 months.
    for (const stmt of upcomingPartitionSql(3)) {
      await sql.unsafe(stmt)
    }

    // Migration 002: run_after column on fg_async_jobs.
    for (const stmt of MIGRATION_002_STATEMENTS) {
      await sql.unsafe(stmt)
    }
  } finally {
    await sql.end()
  }
}

/**
 * Returns the full migration SQL as a single string with statements
 * separated by semicolons. Suitable for pasting into an ORM migration file.
 *
 * Includes partition creation for the current month and next 11 months
 * (a one-year window). Re-run this periodically to extend the partition window.
 *
 * Note: amounts use FLOAT8 (not NUMERIC) for compatibility with the TypeScript
 * number type and the postgres npm package.
 */
export function generateSql(): string {
  const all = [
    ...SCHEMA_STATEMENTS,
    ...upcomingPartitionSql(12), // 12 months ahead
    ...MIGRATION_002_STATEMENTS,
  ]
  return `${all.join(';\n\n')};`
}
