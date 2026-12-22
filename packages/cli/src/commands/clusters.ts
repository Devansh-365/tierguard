/**
 * fg clusters list|inspect|ban|approve|split
 */
import * as readline from 'node:readline'

import type { ClusterStatus } from '@freemium-guard/shared'
import { openDb } from '../db.js'
import type { OutputContext } from '../output.js'
import { fail, header, info, ok, table } from '../output.js'

export interface ClustersListOptions {
  status?: string
  appId?: string
  databaseUrl?: string
  json?: boolean
  pglite?: boolean
  cwd?: string
}

export interface ClusterActionOptions {
  clusterId: string
  appId?: string
  databaseUrl?: string
  json?: boolean
  pglite?: boolean
  yes?: boolean
  cwd?: string
}

export interface ClusterSplitOptions extends ClusterActionOptions {
  accounts: string // comma-separated account IDs
}

async function prompt(question: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
    rl.question(question, (answer) => {
      rl.close()
      resolve(answer.trim())
    })
  })
}

export async function runClustersList(opts: ClustersListOptions): Promise<void> {
  const ctx: OutputContext = { json: opts.json ?? false, yes: false }
  const appId = opts.appId ?? 'default'

  if (!opts.json) header(ctx, 'fg clusters list')

  const db = await openDb({ pglite: opts.pglite, databaseUrl: opts.databaseUrl, cwd: opts.cwd })

  try {
    const clusters = await db.transaction(async (tx) => {
      return tx.clusters.list(appId, {
        status: opts.status as ClusterStatus | undefined,
        limit: 50,
      })
    })

    if (opts.json) {
      console.log(JSON.stringify({ ok: true, data: clusters }))
    } else {
      table(
        ctx,
        clusters.map((c) => ({
          id: c.id.slice(0, 8) + '...',
          status: c.status,
          members: String(c.memberCount),
          maxScore: c.maxScore != null ? String(c.maxScore) : '-',
          frozenAt: c.frozenAt ? (c.frozenAt as Date).toISOString().slice(0, 10) : '-',
        })),
      )
    }
  } catch (err) {
    fail(ctx, `clusters list failed: ${err instanceof Error ? err.message : String(err)}`)
    process.exitCode = 1
  } finally {
    await db.end?.()
  }
}

export async function runClusterInspect(opts: ClusterActionOptions): Promise<void> {
  const ctx: OutputContext = { json: opts.json ?? false, yes: false }

  if (!opts.json) header(ctx, `fg cluster inspect ${opts.clusterId}`)

  const db = await openDb({ pglite: opts.pglite, databaseUrl: opts.databaseUrl, cwd: opts.cwd })

  try {
    const cluster = await db.transaction(async (tx) => {
      return tx.clusters.getById(opts.clusterId)
    })

    if (!cluster) {
      fail(ctx, `Cluster ${opts.clusterId} not found`)
      process.exitCode = 1
      return
    }

    if (opts.json) {
      console.log(JSON.stringify({ ok: true, data: cluster }))
    } else {
      info(ctx, `ID:        ${cluster.id}`)
      info(ctx, `App:       ${cluster.appId}`)
      info(ctx, `Status:    ${cluster.status}`)
      info(ctx, `Members:   ${cluster.memberCount}`)
      info(ctx, `Max score: ${cluster.maxScore ?? '-'}`)
      info(ctx, `Created:   ${(cluster.createdAt as Date).toISOString()}`)
      if (cluster.frozenAt) {
        info(ctx, `Frozen:    ${(cluster.frozenAt as Date).toISOString()}`)
      }
      if (cluster.reviewedBy) {
        info(ctx, `Reviewed by: ${cluster.reviewedBy}`)
      }
    }
  } catch (err) {
    fail(ctx, `cluster inspect failed: ${err instanceof Error ? err.message : String(err)}`)
    process.exitCode = 1
  } finally {
    await db.end?.()
  }
}

export async function runClusterBan(opts: ClusterActionOptions): Promise<void> {
  const ctx: OutputContext = { json: opts.json ?? false, yes: opts.yes ?? false }

  if (!opts.json) header(ctx, `fg cluster ban ${opts.clusterId}`)

  const db = await openDb({ pglite: opts.pglite, databaseUrl: opts.databaseUrl, cwd: opts.cwd })

  try {
    await db.transaction(async (tx) => {
      await tx.clusters.updateStatus(opts.clusterId, 'banned')
    })
    ok(ctx, `Cluster ${opts.clusterId} banned`)
  } catch (err) {
    fail(ctx, `cluster ban failed: ${err instanceof Error ? err.message : String(err)}`)
    process.exitCode = 1
  } finally {
    await db.end?.()
  }
}

export async function runClusterApprove(opts: ClusterActionOptions): Promise<void> {
  const ctx: OutputContext = { json: opts.json ?? false, yes: opts.yes ?? false }

  if (!opts.json) header(ctx, `fg cluster approve ${opts.clusterId}`)

  const db = await openDb({ pglite: opts.pglite, databaseUrl: opts.databaseUrl, cwd: opts.cwd })

  try {
    await db.transaction(async (tx) => {
      await tx.clusters.updateStatus(opts.clusterId, 'approved')
    })
    ok(ctx, `Cluster ${opts.clusterId} approved`)
  } catch (err) {
    fail(ctx, `cluster approve failed: ${err instanceof Error ? err.message : String(err)}`)
    process.exitCode = 1
  } finally {
    await db.end?.()
  }
}

export async function runClusterSplit(opts: ClusterSplitOptions): Promise<void> {
  const ctx: OutputContext = { json: opts.json ?? false, yes: opts.yes ?? false }
  const appId = opts.appId ?? 'default'
  const accountIds = opts.accounts
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)

  if (accountIds.length === 0) {
    fail(ctx, 'No account IDs provided. Use --accounts id1,id2,...')
    process.exitCode = 1
    return
  }

  // Confirmation unless --yes
  if (!ctx.yes && process.stdin.isTTY) {
    const answer = await prompt(
      `Split ${accountIds.length} account(s) from cluster ${opts.clusterId} into a new cluster? (yes/no): `,
    )
    if (answer !== 'yes' && answer !== 'y') {
      info(ctx, 'Cancelled')
      return
    }
  }

  if (!opts.json) header(ctx, `fg cluster split ${opts.clusterId}`)

  const db = await openDb({ pglite: opts.pglite, databaseUrl: opts.databaseUrl, cwd: opts.cwd })

  try {
    const newCluster = await db.transaction(async (tx) => {
      return tx.clusters.split(opts.clusterId, accountIds, appId)
    })

    if (opts.json) {
      console.log(
        JSON.stringify({
          ok: true,
          data: { newClusterId: newCluster.id, accountsMoved: accountIds.length },
        }),
      )
    } else {
      ok(ctx, `Split complete. New cluster ID: ${newCluster.id}`)
      info(ctx, `Accounts moved: ${accountIds.length}`)
    }
  } catch (err) {
    fail(ctx, `cluster split failed: ${err instanceof Error ? err.message : String(err)}`)
    process.exitCode = 1
  } finally {
    await db.end?.()
  }
}
