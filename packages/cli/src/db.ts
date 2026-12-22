/**
 * Database connection helper for the CLI.
 * Reads DATABASE_URL from the environment (or .env.local if present).
 */
import { readFile } from 'node:fs/promises'
import path from 'node:path'

import type { DatabasePort } from '@freemium-guard/shared'

/** Load a minimal .env file, do not override already-set env vars. */
async function loadDotEnv(cwd: string): Promise<void> {
  for (const name of ['.env.local', '.env']) {
    try {
      const raw = await readFile(path.join(cwd, name), 'utf8')
      for (const line of raw.split('\n')) {
        const trimmed = line.trim()
        if (!trimmed || trimmed.startsWith('#')) continue
        const eqIdx = trimmed.indexOf('=')
        if (eqIdx < 0) continue
        const key = trimmed.slice(0, eqIdx).trim()
        const val = trimmed
          .slice(eqIdx + 1)
          .trim()
          .replace(/^["']|["']$/g, '')
        if (key && !(key in process.env)) {
          process.env[key] = val
        }
      }
      break
    } catch {
      // file absent
    }
  }
}

export interface DbOptions {
  pglite?: boolean
  databaseUrl?: string
  cwd?: string
}

export async function openDb(opts: DbOptions = {}): Promise<DatabasePort> {
  const cwd = opts.cwd ?? process.cwd()
  await loadDotEnv(cwd)

  if (opts.pglite) {
    const { createPGliteDatabase } = await import('@freemium-guard/db-postgres')
    return createPGliteDatabase()
  }

  const url = opts.databaseUrl ?? process.env['DATABASE_URL']
  if (!url) {
    throw new Error('DATABASE_URL is not set. Pass --database-url or set it in your environment.')
  }

  const { createPostgresDatabase } = await import('@freemium-guard/db-postgres')
  return createPostgresDatabase(url)
}
