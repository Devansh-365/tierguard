/**
 * @freemium-guard/db-postgres
 *
 * Full DatabasePort implementation for Postgres and PGlite.
 *
 * Public API:
 *
 *   createPGliteDatabase()
 *     Returns a DatabasePort backed by an in-memory PGlite instance.
 *     Migrations run lazily on the first transaction() call.
 *     Use this in tests and local dev.
 *
 *   createPostgresDatabase(connectionString, options?)
 *     Returns a DatabasePort backed by a real Postgres connection.
 *     Run migrate() separately before first use.
 *
 *   migrate(connectionString)
 *     Run SQL migrations against a Postgres database.
 *
 *   generateSql()
 *     Return the full migration SQL as a string for ORM users.
 */

export { createTestDatabase, dropTestDatabase, generateSql, migrate } from './migrate.js'
export { createPGliteDatabase, PGliteDatabasePort } from './pglite-factory.js'
export {
  createPostgresDatabase,
  type PostgresDatabaseOptions,
  PostgresDatabasePort,
} from './postgres-factory.js'
