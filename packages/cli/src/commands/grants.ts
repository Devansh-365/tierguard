/**
 * tg grants list|unfreeze
 */

import { openDb } from '../db.js'
import type { OutputContext } from '../output.js'
import { fail, header, info, ok, table } from '../output.js'

export interface GrantsListOptions {
  accountId?: string
  appId?: string
  databaseUrl?: string
  json?: boolean
  pglite?: boolean
  cwd?: string
}

export interface GrantUnfreezeOptions {
  grantId: string
  databaseUrl?: string
  json?: boolean
  pglite?: boolean
  cwd?: string
}

export async function runGrantsList(opts: GrantsListOptions): Promise<void> {
  const ctx: OutputContext = { json: opts.json ?? false, yes: false }
  const appId = opts.appId ?? 'default'

  if (!opts.json) header(ctx, 'tg grants list')

  if (!opts.accountId) {
    fail(ctx, 'Pass --account <account_id> to list grants for a specific account')
    process.exitCode = 1
    return
  }

  const db = await openDb({ pglite: opts.pglite, databaseUrl: opts.databaseUrl, cwd: opts.cwd })

  try {
    const grants = await db.transaction(async (tx) => {
      return tx.grants.listForAccount(appId, opts.accountId!)
    })

    if (opts.json) {
      console.log(JSON.stringify({ ok: true, data: grants }))
    } else {
      if (grants.length === 0) {
        info(ctx, `No active grants for account ${opts.accountId}`)
      } else {
        table(
          ctx,
          grants.map((g) => ({
            id: g.id.slice(0, 8) + '...',
            type: g.benefitType,
            status: g.status,
            remaining: g.remaining != null ? String(g.remaining) : '-',
            dailyCap: g.dailyCap != null ? String(g.dailyCap) : '-',
            frozenAt: g.frozenAt ? (g.frozenAt as Date).toISOString().slice(0, 10) : '-',
          })),
        )
      }
    }
  } catch (err) {
    fail(ctx, `grants list failed: ${err instanceof Error ? err.message : String(err)}`)
    process.exitCode = 1
  } finally {
    await db.end?.()
  }
}

export async function runGrantUnfreeze(opts: GrantUnfreezeOptions): Promise<void> {
  const ctx: OutputContext = { json: opts.json ?? false, yes: false }

  if (!opts.json) header(ctx, `tg grants unfreeze ${opts.grantId}`)

  const db = await openDb({ pglite: opts.pglite, databaseUrl: opts.databaseUrl, cwd: opts.cwd })

  try {
    await db.transaction(async (tx) => {
      await tx.grants.setStatus(opts.grantId, 'released')
    })
    ok(ctx, `Grant ${opts.grantId} unfrozen (status: released)`)
  } catch (err) {
    fail(ctx, `grants unfreeze failed: ${err instanceof Error ? err.message : String(err)}`)
    process.exitCode = 1
  } finally {
    await db.end?.()
  }
}
