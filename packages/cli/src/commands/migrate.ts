/**
 * fg migrate - run freemium-guard SQL migrations against a Postgres database.
 */
import { readFile } from 'node:fs/promises'
import path from 'node:path'

import type { OutputContext } from '../output.js'
import { fail, header, info, ok } from '../output.js'

export interface MigrateOptions {
  databaseUrl?: string
  json?: boolean
  cwd?: string
}

async function loadEnvLocal(cwd: string): Promise<void> {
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
        if (key && !(key in process.env)) process.env[key] = val
      }
      break
    } catch {
      // file absent
    }
  }
}

export async function runMigrate(opts: MigrateOptions): Promise<void> {
  const cwd = opts.cwd ?? process.cwd()
  await loadEnvLocal(cwd)

  const ctx: OutputContext = { json: opts.json ?? false, yes: false }
  header(ctx, 'freemium-guard migrate')

  const url = opts.databaseUrl ?? process.env['DATABASE_URL']
  if (!url) {
    fail(ctx, 'DATABASE_URL is not set. Add it to .env.local or pass --database-url.')
    process.exitCode = 1
    return
  }

  info(ctx, 'Running migrations...')

  try {
    const { migrate } = await import('@freemium-guard/db-postgres')
    await migrate(url)
    ok(ctx, 'Migrations complete')
  } catch (err) {
    fail(ctx, `Migration failed: ${err instanceof Error ? err.message : String(err)}`)
    process.exitCode = 1
  }
}
