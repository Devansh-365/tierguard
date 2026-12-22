/**
 * fg shadow-report --since <duration>
 *
 * Shows what shadow mode would have blocked in a given time window.
 */

import { openDb } from '../db.js'
import type { OutputContext } from '../output.js'
import { fail, header, info, table } from '../output.js'

export interface ShadowReportOptions {
  since?: string // e.g. "7d", "30d", "24h"
  appId?: string
  databaseUrl?: string
  json?: boolean
  pglite?: boolean
  cwd?: string
}

function parseSince(since: string): Date {
  const match = /^(\d+)(d|h|m)$/.exec(since)
  if (!match) throw new Error(`Invalid --since value "${since}". Use format: 7d, 24h, 30m`)
  const [, num, unit] = match
  const ms = Number(num) * (unit === 'd' ? 86400000 : unit === 'h' ? 3600000 : 60000)
  return new Date(Date.now() - ms)
}

export interface ShadowReportRow {
  accountId: string
  tier: string
  reasons: string
  score: number
  createdAt: string
}

export interface ShadowReportResult {
  since: string
  total: number
  byTier: Record<string, number>
  topReasons: Array<{ reason: string; count: number }>
  rows: ShadowReportRow[]
}

export async function runShadowReport(opts: ShadowReportOptions): Promise<ShadowReportResult> {
  const ctx: OutputContext = { json: opts.json ?? false, yes: false }
  const appId = opts.appId ?? 'default'
  const sinceStr = opts.since ?? '7d'
  const sinceDate = parseSince(sinceStr)

  if (!opts.json) header(ctx, `fg shadow-report (last ${sinceStr})`)

  const db = await openDb({ pglite: opts.pglite, databaseUrl: opts.databaseUrl, cwd: opts.cwd })

  try {
    const until = new Date()
    const { decisions, nextCursor } = await db.transaction((tx) =>
      tx.decisions.list({ appId, mode: 'shadow', since: sinceDate, until, limit: 200 }),
    )

    // Aggregate by tier and collect top reasons
    const byTier: Record<string, number> = {
      allow: 0,
      allow_reduced: 0,
      step_up: 0,
      hold: 0,
      deny: 0,
    }
    const reasonCounts = new Map<string, number>()
    for (const d of decisions) {
      byTier[d.decision] = (byTier[d.decision] ?? 0) + 1
      for (const r of d.reasons) {
        reasonCounts.set(r.code, (reasonCounts.get(r.code) ?? 0) + 1)
      }
    }
    const topReasons = Array.from(reasonCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([reason, count]) => ({ reason, count }))

    const rows: ShadowReportRow[] = decisions.map((d) => ({
      accountId: d.accountId,
      tier: d.decision,
      score: d.finalScore,
      reasons: d.reasons.map((r) => r.code).join(', '),
      createdAt: d.createdAt instanceof Date ? d.createdAt.toISOString() : String(d.createdAt),
    }))

    const result: ShadowReportResult = {
      since: sinceDate.toISOString(),
      total: decisions.length,
      byTier,
      topReasons,
      rows,
    }

    if (opts.json) {
      console.log(JSON.stringify({ ok: true, data: result, nextCursor }))
    } else {
      info(ctx, `Period: ${sinceDate.toISOString()} to ${until.toISOString()}`)
      info(ctx, `Total shadow decisions: ${result.total}`)
      if (nextCursor) info(ctx, `(result capped at 200; use --since to narrow the window)`)
      if (result.rows.length === 0) {
        info(ctx, 'No shadow decisions found in this window.')
        info(ctx, 'Tip: Make sure mode is set to "shadow" in freemium-guard.config.ts')
      } else {
        table(
          ctx,
          result.rows.map((r) => ({
            accountId: `${r.accountId.slice(0, 8)}...`,
            tier: r.tier,
            score: String(r.score),
            reasons: r.reasons,
            createdAt: r.createdAt.slice(0, 10),
          })),
        )
      }
    }

    return result
  } catch (err) {
    fail(ctx, `shadow-report failed: ${err instanceof Error ? err.message : String(err)}`)
    process.exitCode = 1
    return {
      since: sinceDate.toISOString(),
      total: 0,
      byTier: {},
      topReasons: [],
      rows: [],
    }
  } finally {
    await db.end?.()
  }
}
