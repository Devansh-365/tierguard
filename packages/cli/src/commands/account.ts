/**
 * fg account inspect|override
 */
import { ReasonCode } from '@freemium-guard/shared'
import { openDb } from '../db.js'
import type { OutputContext } from '../output.js'
import { fail, header, info, ok } from '../output.js'

export interface AccountInspectOptions {
  accountId: string
  databaseUrl?: string
  json?: boolean
  pglite?: boolean
  cwd?: string
}

export interface AccountOverrideOptions extends AccountInspectOptions {
  tier: string
  reason: string
}

export async function runAccountInspect(opts: AccountInspectOptions): Promise<void> {
  const ctx: OutputContext = { json: opts.json ?? false, yes: false }

  if (!opts.json) header(ctx, `fg account inspect ${opts.accountId}`)

  const db = await openDb({ pglite: opts.pglite, databaseUrl: opts.databaseUrl, cwd: opts.cwd })

  try {
    // Try internal UUID lookup first; fall back to externalId lookup.
    // This lets the caller pass either the internal UUID or the app-assigned externalId.
    const appId = 'default'
    const account = await db.transaction(async (tx) => {
      const byId = await tx.accounts.getById(opts.accountId)
      if (byId) return byId
      // Not a UUID or not found by ID: try externalId
      return tx.accounts.getByExternalId(appId, opts.accountId)
    })

    if (!account) {
      fail(ctx, `Account ${opts.accountId} not found`)
      process.exitCode = 1
      return
    }

    if (opts.json) {
      console.log(JSON.stringify({ ok: true, data: account }))
    } else {
      info(ctx, `ID:          ${account.id}`)
      info(ctx, `External ID: ${account.externalId}`)
      info(ctx, `App ID:      ${account.appId}`)
      info(ctx, `Status:      ${account.status}`)
      info(ctx, `Risk score:  ${account.riskScore}`)
      info(ctx, `Risk tier:   ${account.riskTier}`)
      info(ctx, `Cluster:     ${account.clusterId ?? '-'}`)
      info(ctx, `Created:     ${(account.createdAt as Date).toISOString()}`)
    }
  } catch (err) {
    fail(ctx, `account inspect failed: ${err instanceof Error ? err.message : String(err)}`)
    process.exitCode = 1
  } finally {
    await db.end?.()
  }
}

export async function runAccountOverride(opts: AccountOverrideOptions): Promise<void> {
  const ctx: OutputContext = { json: opts.json ?? false, yes: false }
  const validTiers = ['allow', 'allow_reduced', 'step_up', 'hold', 'deny'] as const
  type ValidTier = (typeof validTiers)[number]

  if (!validTiers.includes(opts.tier as ValidTier)) {
    fail(ctx, `Invalid tier "${opts.tier}". Choose: ${validTiers.join(', ')}`)
    process.exitCode = 1
    return
  }

  if (!opts.json) header(ctx, `fg account override ${opts.accountId}`)

  const db = await openDb({ pglite: opts.pglite, databaseUrl: opts.databaseUrl, cwd: opts.cwd })

  try {
    await db.transaction(async (tx) => {
      await tx.decisions.insert({
        appId: 'default',
        accountId: opts.accountId,
        trigger: 'manual',
        phase: 'sync',
        decision: opts.tier as ValidTier,
        scoringModelVersion: 'manual-override',
        reasons: [
          {
            // No MANUAL_OVERRIDE code exists; SYSTEM_EVALUATION_FAILED is the
            // closest available code for a human-initiated override.
            code: ReasonCode.SYSTEM_EVALUATION_FAILED,
            category: 'SYSTEM',
            points: 0,
            description: opts.reason,
          },
        ],
        rawScore: 0,
        finalScore: 0,
        mode: 'enforce',
        durationMs: 0,
      })
    })
    ok(ctx, `Override recorded for ${opts.accountId}: tier=${opts.tier}`)
    info(ctx, `Reason: ${opts.reason}`)
  } catch (err) {
    fail(ctx, `account override failed: ${err instanceof Error ? err.message : String(err)}`)
    process.exitCode = 1
  } finally {
    await db.end?.()
  }
}
