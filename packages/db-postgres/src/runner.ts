/**
 * Minimal query runner abstraction that works for both PGlite and the postgres npm package.
 *
 * Both drivers return rows with snake_case column names matching the SQL schema.
 * The mappers in mappers.ts convert to camelCase TypeScript types.
 */

export type DbRow = Record<string, unknown>

/** Common query interface satisfied by both Postgres and PGlite transaction clients. */
export interface QueryRunner {
  query<T extends DbRow = DbRow>(sql: string, params?: unknown[]): Promise<T[]>
}
