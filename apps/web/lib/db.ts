import { createPGliteDatabase } from '@freemium-guard/db-postgres'

// Use PGlite for local dev and demo builds (no Postgres required).
// In production, replace with createPostgresDatabase(process.env.DATABASE_URL!)
let _db: ReturnType<typeof createPGliteDatabase> | null = null

export function getDb() {
  if (!_db) {
    _db = createPGliteDatabase()
  }
  return _db
}

export const db = getDb()
