/**
 * fg generate - output migration SQL for ORM users (drizzle, prisma, kysely, raw sql).
 */
import type { OutputContext } from '../output.js'
import { fail, header, info } from '../output.js'

export interface GenerateOptions {
  adapter?: 'drizzle' | 'prisma' | 'kysely' | 'sql'
  json?: boolean
}

export async function runGenerate(opts: GenerateOptions): Promise<void> {
  const ctx: OutputContext = { json: opts.json ?? false, yes: false }
  const adapter = opts.adapter ?? 'sql'

  if (adapter !== 'sql' && adapter !== 'drizzle' && adapter !== 'prisma' && adapter !== 'kysely') {
    fail(ctx, `Unknown adapter "${adapter}". Choose: drizzle, prisma, kysely, sql`)
    process.exitCode = 1
    return
  }

  if (!opts.json) header(ctx, `freemium-guard generate (${adapter})`)

  try {
    const { generateSql } = await import('@freemium-guard/db-postgres')
    const sql = generateSql()

    if (adapter === 'sql') {
      if (opts.json) {
        console.log(JSON.stringify({ ok: true, data: { sql } }))
      } else {
        console.log(sql)
      }
      return
    }

    // For ORM adapters, we emit the raw SQL wrapped in a comment explaining
    // that the user should run it as a raw migration alongside their ORM.
    info(
      ctx,
      `${adapter} support: paste the SQL below into a raw migration file in your ${adapter} migrations directory.`,
    )
    if (opts.json) {
      console.log(JSON.stringify({ ok: true, data: { adapter, sql } }))
    } else {
      console.log('\n-- freemium-guard schema migration\n')
      console.log(sql)
    }
  } catch (err) {
    fail(ctx, `generate failed: ${err instanceof Error ? err.message : String(err)}`)
    process.exitCode = 1
  }
}
