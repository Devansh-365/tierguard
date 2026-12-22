/**
 * fg sweep - run releaseDue, clawbacks, and merge recheck once.
 * Designed to run from a cron job.
 */

import { openDb } from '../db.js'
import type { OutputContext } from '../output.js'
import { fail, header, ok } from '../output.js'

export interface SweepOptions {
  appId?: string
  databaseUrl?: string
  json?: boolean
  pglite?: boolean
  cwd?: string
}

export interface SweepResult {
  releasedGrants: number
  clawedBackGrants: number
  mergeRechecks: number
}

export async function runSweep(opts: SweepOptions): Promise<SweepResult> {
  const ctx: OutputContext = { json: opts.json ?? false, yes: false }
  const appId = opts.appId ?? 'default'

  if (!opts.json) header(ctx, 'fg sweep')

  const db = await openDb({ pglite: opts.pglite, databaseUrl: opts.databaseUrl, cwd: opts.cwd })

  const result: SweepResult = { releasedGrants: 0, clawedBackGrants: 0, mergeRechecks: 0 }

  try {
    const [{ releaseDueGrants, runClawbacks }, { recheckMerges }, { resolveConfig }] =
      await Promise.all([
        import('@freemium-guard/credit-policy'),
        import('@freemium-guard/core'),
        import('@freemium-guard/shared'),
      ])

    // 1. Release due grants (delay period elapsed)
    const releaseResult = await releaseDueGrants({ db, appId })
    result.releasedGrants = releaseResult.releasedCount

    // 2. Run clawbacks (48h+ frozen grants with no pending appeal)
    const clawbackResult = await runClawbacks({ db, appId })
    result.clawedBackGrants = clawbackResult.clawedBackCount

    // 3. Recheck recent merges (CR2: 15-minute window)
    const secret = process.env['FG_HMAC_SECRET'] ?? 'dev-only-fallback-32-chars-xxxxxxx'
    const config = resolveConfig({ hmacSecret: secret, appId, mode: 'shadow' })
    const rechecked = await recheckMerges({ config, db })
    result.mergeRechecks = rechecked

    if (opts.json) {
      console.log(JSON.stringify({ ok: true, data: result }))
    } else {
      ok(ctx, `Released grants:    ${result.releasedGrants}`)
      ok(ctx, `Clawed back grants: ${result.clawedBackGrants}`)
      ok(ctx, `Merge rechecks:     ${result.mergeRechecks}`)
    }
  } catch (err) {
    fail(ctx, `sweep failed: ${err instanceof Error ? err.message : String(err)}`)
    process.exitCode = 1
  } finally {
    await db.end?.()
  }

  return result
}
