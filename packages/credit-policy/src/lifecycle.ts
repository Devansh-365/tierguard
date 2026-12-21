import type { Appeal, DatabasePort, Grant } from '@freemium-guard/shared'
import { CLAWBACK_HOURS } from '@freemium-guard/shared'

// ---------------------------------------------------------------------------
// Freeze
// ---------------------------------------------------------------------------

export interface FreezeClusterGrantsParams {
  db: DatabasePort
  clusterId: string
  appId: string
}

export interface FreezeClusterGrantsResult {
  /** Number of grants that were frozen (released + pending). */
  frozenCount: number
}

/**
 * Immediately freeze all released and pending grants for every account in
 * the given cluster (ADR-6, UD5).
 *
 * Called when a cluster merge exceeds the size cap or is flagged for review.
 * guard() rejects spend attempts on frozen grants.
 */
export async function freezeClusterGrants(
  params: FreezeClusterGrantsParams,
): Promise<FreezeClusterGrantsResult> {
  const { db, clusterId, appId } = params
  return db.transaction(async (tx) => {
    const frozenCount = await tx.grants.freezeForCluster(clusterId, appId)
    return { frozenCount }
  })
}

// ---------------------------------------------------------------------------
// Appeal
// ---------------------------------------------------------------------------

export interface FileAppealParams {
  db: DatabasePort
  appId: string
  accountId: string
  grantId: string
  reason: string
}

export interface FileAppealResult {
  appeal: Appeal
}

/**
 * File an appeal for a frozen grant.
 *
 * The presence of a pending appeal pauses the 48-hour automatic clawback
 * timer (ADR-6). The grant stays frozen while the appeal is pending.
 */
export async function fileAppeal(params: FileAppealParams): Promise<FileAppealResult> {
  const { db, appId, accountId, grantId, reason } = params
  return db.transaction(async (tx) => {
    const appeal = await tx.appeals.insert({ appId, accountId, grantId, reason })
    return { appeal }
  })
}

// ---------------------------------------------------------------------------
// Resolve appeal
// ---------------------------------------------------------------------------

export interface ResolveAppealParams {
  db: DatabasePort
  /**
   * The appeal id to resolve.
   * The caller must have obtained this from a prior fileAppeal() call.
   */
  appealId: string
  /**
   * The grant linked to the appeal.
   * Required so approve can unfreeze the grant atomically.
   */
  grantId: string
  outcome: 'approve' | 'reject'
  reviewedBy: string
}

export interface ResolveAppealResult {
  /** Set when outcome=approve and the grant was successfully unfrozen. */
  grant: Grant | null
  released: boolean
}

/**
 * Approve or reject a pending appeal.
 *
 * Approve: sets appeal status to 'approved' and unfreezes the grant (status
 *          back to 'released'), allowing spend to resume.
 * Reject:  sets appeal status to 'rejected'; the grant stays frozen and the
 *          next runClawbacks() call will execute the clawback.
 */
export async function resolveAppeal(params: ResolveAppealParams): Promise<ResolveAppealResult> {
  const { db, appealId, grantId, outcome, reviewedBy } = params

  return db.transaction(async (tx) => {
    await tx.appeals.updateStatus(
      appealId,
      outcome === 'approve' ? 'approved' : 'rejected',
      reviewedBy,
    )

    if (outcome === 'approve') {
      await tx.grants.unfreeze(grantId)
      const grant = await tx.grants.getById(grantId)
      return { grant, released: grant?.status === 'released' }
    }

    return { grant: null, released: false }
  })
}

// ---------------------------------------------------------------------------
// Clawbacks
// ---------------------------------------------------------------------------

export interface RunClawbacksParams {
  db: DatabasePort
  appId: string
  /** Override the clawback window. Defaults to CLAWBACK_HOURS (48). */
  clawbackHours?: number
  /** Override the current time (useful for testing). Defaults to new Date(). */
  now?: Date
}

export interface RunClawbacksResult {
  /** Number of grants that were clawed back this run. */
  clawedBackCount: number
}

/**
 * Process automatic 48-hour clawbacks (ADR-6, UD5).
 *
 * For each frozen grant where `frozen_at + clawbackHours < cutoffTime` and
 * no pending appeal exists, sets status='clawed_back'.
 *
 * Spent credits (status='consumed') are never touched. Fully consumed grants
 * are reported via GRANT_CLAWBACK_PARTIAL by the caller but their status
 * stays 'consumed'.
 */
export async function runClawbacks(params: RunClawbacksParams): Promise<RunClawbacksResult> {
  const { db, appId, clawbackHours = CLAWBACK_HOURS, now = new Date() } = params

  const cutoffTime = new Date(now.getTime() - clawbackHours * 3_600_000)

  return db.transaction(async (tx) => {
    const clawedBackCount = await tx.grants.processClawbacks(cutoffTime, appId)
    return { clawedBackCount }
  })
}

// ---------------------------------------------------------------------------
// Release due grants
// ---------------------------------------------------------------------------

export interface ReleaseDueGrantsParams {
  db: DatabasePort
  appId: string
  /** Override the current time. Defaults to new Date(). */
  now?: Date
}

export interface ReleaseDueGrantsResult {
  releasedCount: number
}

/**
 * Release delayed grants whose releaseAt has passed.
 *
 * Pending grants with releaseAt <= now become 'released'. Frozen or
 * clawed-back grants are never touched.
 */
export async function releaseDueGrants(
  params: ReleaseDueGrantsParams,
): Promise<ReleaseDueGrantsResult> {
  const { db, appId, now = new Date() } = params
  return db.transaction(async (tx) => {
    const releasedCount = await tx.grants.releaseDue(now, appId)
    return { releasedCount }
  })
}

// ---------------------------------------------------------------------------
// Complete verification (step_up)
// ---------------------------------------------------------------------------

export interface CompleteVerificationParams {
  db: DatabasePort
  grantId: string
}

export interface CompleteVerificationResult {
  grant: Grant | null
  /** True when the grant was successfully transitioned to released. */
  released: boolean
}

/**
 * Mark a step_up grant as verified and release it.
 *
 * Called after successful OTP or card verification. Transitions the grant
 * from 'pending' to 'released' so guard() will allow spend.
 */
export async function completeVerification(
  params: CompleteVerificationParams,
): Promise<CompleteVerificationResult> {
  const { db, grantId } = params
  return db.transaction(async (tx) => {
    const grant = await tx.grants.getById(grantId)
    if (grant?.status !== 'pending') {
      return { grant: grant ?? null, released: false }
    }
    // Use setStatus to transition pending -> released
    await tx.grants.setStatus(grantId, 'released')
    const updated = await tx.grants.getById(grantId)
    return { grant: updated, released: updated?.status === 'released' }
  })
}
