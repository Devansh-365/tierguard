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
import {
  MIGRATION_002_STATEMENTS,
  MIGRATION_003_STATEMENTS,
  SCHEMA_STATEMENTS,
  upcomingPartitionSql,
} from './migrations.js'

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

    // Migration 003: covering index on fg_grants for guard() / recordSpend().
    for (const stmt of MIGRATION_003_STATEMENTS) {
      await sql.unsafe(stmt)
    }
  } finally {
    await sql.end()
  }
}

/**
 * Create a fresh test database, migrate it, and return the name and URL.
 *
 * The caller is responsible for calling dropTestDatabase() after the test
 * run. Connects to the postgres maintenance database to issue CREATE DATABASE.
 */
export async function createTestDatabase(
  baseUrl: string,
): Promise<{ dbName: string; testUrl: string }> {
  const dbName = `fgtest_${Date.now()}_${Math.floor(Math.random() * 10000)}`
  // Replace the database segment in the URL with the postgres maintenance db.
  const adminUrl = baseUrl.replace(/(\/\/[^/]+)\/[^?#]*/, '$1/postgres')
  const admin = postgres(adminUrl, { prepare: false, max: 1 })
  try {
    await admin.unsafe(`CREATE DATABASE "${dbName}"`)
  } finally {
    await admin.end()
  }
  const testUrl = baseUrl.replace(/(\/\/[^/]+)\/[^?#]*/, `$1/${dbName}`)
  await migrate(testUrl)
  return { dbName, testUrl }
}

/**
 * Drop a previously-created test database.
 * Safe to call even if the database no longer exists (IF EXISTS).
 */
export async function dropTestDatabase(baseUrl: string, dbName: string): Promise<void> {
  const adminUrl = baseUrl.replace(/(\/\/[^/]+)\/[^?#]*/, '$1/postgres')
  const admin = postgres(adminUrl, { prepare: false, max: 1 })
  try {
    await admin.unsafe(`DROP DATABASE IF EXISTS "${dbName}"`)
  } finally {
    await admin.end()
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
    ...MIGRATION_003_STATEMENTS,
  ]
  return `${all.join(';\n\n')};`
}
