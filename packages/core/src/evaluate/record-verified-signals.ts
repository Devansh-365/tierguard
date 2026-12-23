/**
 * recordVerifiedSignals: post-verification signal ingestion with late-farm detection.
 *
 * Called by adapters (OTP, Razorpay, Stripe, Better Auth) after a user has
 * successfully completed a verification step. It:
 *   1. Acquires advisory locks for hard signals in sorted order (deadlock prevention)
 *   2. Upserts the signals and builds per-signal scores
 *   3. Runs the cluster union-find merge for any hard signals with co-sharers
 *   4. Farm detection rule (plan 3.5-3.7):
 *      When a verified HARD clue joins an account to another account's cluster
 *      (merge happened), the cluster is confirmed as a farm. The engine:
 *        - Marks the cluster flagged
 *        - Freezes the unused (released, remaining > 0) grants of every cluster
 *          member EXCEPT the oldest account (by createdAt). The oldest account is
 *          the original legitimate signup; later accounts are the farm.
 *        - Records a decision with trigger='late_signal' for the joining account.
 *      Spent credits (remaining = 0) are never clawed back here.
 *   5. Cluster-cap rule: when the final cluster exceeds clusterCap members, flags
 *      the cluster and freezes ALL grants (this is on top of the farm rule).
 *
 * Returns the updated tier/score/reasons for the joining account plus the
 * frozenGrantIds frozen by the farm rule.
 */

import type {
  DatabasePort,
  DecisionReason,
  DecisionTier,
  Tx,
  VerifiedSignalInput,
} from '@tierguard/shared'
import {
  HARD_SIGNAL_TYPES,
  ReasonCode,
  SCORING_MODEL_VERSION,
  SIGNAL_CATALOGUE_MAP,
  stableId,
  TIER_THRESHOLDS,
} from '@tierguard/shared'
import type { SignalScore } from '../scoring/scorer.js'
import { computeScore } from '../scoring/scorer.js'
import { scoreToTier } from '../scoring/tiers.js'

export type { VerifiedSignalInput }

export interface RecordVerifiedSignalsParams {
  appId: string
  accountId: string
  signals: VerifiedSignalInput[]
  /** Cluster member cap. Exceeding it flags the cluster and freezes ALL grants. */
  clusterCap: number
  db: DatabasePort
  /** Operating mode. In shadow mode decisions are recorded but tiers are not enforced. */
  mode: 'enforce' | 'shadow'
}

export interface RecordVerifiedSignalsResult {
  /** True if the account was merged into (or joined) a cluster during this call. */
  merged: boolean
  /** True if any grants were frozen (by farm rule or cluster cap). */
  frozen: boolean
  /** The resulting cluster id, or null if no cluster formed. */
  clusterId: string | null
  /** IDs of grants frozen by the farm rule (oldest member's grants excluded). */
  frozenGrantIds: string[]
  /** Decision tier for the account after re-scoring with the new signal. */
  tier: DecisionTier
  /** Final risk score 0-100 after the new signal. */
  score: number
  /** Scoring reasons explaining the tier. */
  reasons: readonly DecisionReason[]
}

export async function recordVerifiedSignals(
  params: RecordVerifiedSignalsParams,
): Promise<RecordVerifiedSignalsResult> {
  const { db, ...rest } = params
  return db.transaction((tx) => _recordVerifiedSignalsTx(tx, rest))
}

/** Inner implementation that runs inside a caller-supplied transaction. */
export async function _recordVerifiedSignalsTx(
  tx: Tx,
  params: Omit<RecordVerifiedSignalsParams, 'db'>,
): Promise<RecordVerifiedSignalsResult> {
  const { appId, accountId, signals, clusterCap, mode } = params
  const startTime = Date.now()

  // Step 1: sort hard signals for advisory lock ordering (deadlock prevention)
  const hardSignals = signals.filter((s) => HARD_SIGNAL_TYPES.has(s.signalType))
  const hardSorted = [...hardSignals].sort((a, b) =>
    stableId(a.signalType, a.valueHash).localeCompare(stableId(b.signalType, b.valueHash)),
  )
  for (const sig of hardSorted) {
    await tx.locks.hardSignal(appId, stableId(sig.signalType, sig.valueHash))
  }

  // Step 2: upsert all signals, collect co-sharer data, and build signal scores
  const hardCoSharers = new Map<
    string,
    { signalType: (typeof signals)[number]['signalType']; coSharers: Array<{ accountId: string }> }
  >()
  const signalScores: SignalScore[] = []

  for (const sig of signals) {
    const entry = SIGNAL_CATALOGUE_MAP.get(sig.signalType)
    await tx.signals.upsert({
      appId,
      accountId,
      signalType: sig.signalType,
      valueHash: sig.valueHash,
      valueMeta: null,
      confidence: sig.confidence ?? entry?.confidence ?? 0.5,
      linkTier: entry?.linkTier ?? 'hard',
      source: 'builtin',
      linkable: sig.linkable ?? entry?.linkable ?? true,
      hmacKeyVersion: sig.hmacKeyVersion,
    })

    const isLinkable = sig.linkable ?? entry?.linkable ?? true
    let totalSharingCount = 1

    if (isLinkable) {
      const fanOutCap = entry?.fanOutCap ?? 20
      const coSharers = await tx.signals.findCoSharing(
        appId,
        sig.signalType,
        sig.valueHash,
        fanOutCap + 1,
      )
      totalSharingCount = coSharers.length

      if (HARD_SIGNAL_TYPES.has(sig.signalType) && coSharers.length > 1) {
        const others = coSharers.filter((s) => s.accountId !== accountId)
        if (others.length > 0) {
          hardCoSharers.set(sig.valueHash, { signalType: sig.signalType, coSharers: others })
        }
      }
    }

    signalScores.push({
      signalType: sig.signalType,
      confidence: sig.confidence ?? entry?.confidence ?? 0.5,
      linkable: isLinkable,
      linkTier: entry?.linkTier ?? 'hard',
      category: entry?.category ?? 'IDENTITY',
      totalSharingCount,
    })
  }

  // Step 3: cluster union-find for hard signals with co-sharers
  let merged = false
  const account = await tx.accounts.getById(accountId)
  if (!account) {
    return {
      merged: false,
      frozen: false,
      clusterId: null,
      frozenGrantIds: [],
      tier: 'allow',
      score: 0,
      reasons: [],
    }
  }

  let currentClusterId = account.clusterId

  for (const { signalType: triggerSignal, coSharers } of hardCoSharers.values()) {
    for (const coSharer of coSharers) {
      const coSharerAccount = await tx.accounts.getById(coSharer.accountId)
      if (!coSharerAccount) continue

      // Refresh current account's clusterId in case it changed in a prior loop iteration
      const currentAccount = await tx.accounts.getById(accountId)
      currentClusterId = currentAccount?.clusterId ?? currentClusterId

      const coSharerClusterId = coSharerAccount.clusterId

      if (!currentClusterId && !coSharerClusterId) {
        const accCluster = await tx.clusters.create(appId)
        await tx.accounts.updateCluster(accountId, accCluster.id)
        const csCluster = await tx.clusters.create(appId)
        await tx.accounts.updateCluster(coSharer.accountId, csCluster.id)
        await tx.clusters.merge(csCluster.id, accCluster.id, appId, triggerSignal)
        currentClusterId = accCluster.id
        merged = true
      } else if (!currentClusterId && coSharerClusterId) {
        const accCluster = await tx.clusters.create(appId)
        await tx.accounts.updateCluster(accountId, accCluster.id)
        await tx.clusters.merge(accCluster.id, coSharerClusterId, appId, triggerSignal)
        currentClusterId = coSharerClusterId
        merged = true
      } else if (currentClusterId && !coSharerClusterId) {
        const csCluster = await tx.clusters.create(appId)
        await tx.accounts.updateCluster(coSharer.accountId, csCluster.id)
        await tx.clusters.merge(csCluster.id, currentClusterId, appId, triggerSignal)
        merged = true
      } else if (currentClusterId && coSharerClusterId && currentClusterId !== coSharerClusterId) {
        const clusterA = await tx.clusters.getById(currentClusterId)
        const clusterB = await tx.clusters.getById(coSharerClusterId)
        if (!clusterA || !clusterB) continue

        const [fromId, intoId] =
          clusterA.memberCount >= clusterB.memberCount
            ? [coSharerClusterId, currentClusterId]
            : [currentClusterId, coSharerClusterId]

        await tx.clusters.merge(fromId, intoId, appId, triggerSignal)
        currentClusterId = intoId
        merged = true
      }
    }
  }

  // Step 4: farm detection rule -- fires whenever a merge just occurred
  const frozenGrantIds: string[] = []
  let forcedTier: DecisionTier | null = null
  const forcedReasons: DecisionReason[] = []

  if (merged && currentClusterId) {
    // Mark cluster flagged immediately
    await tx.clusters.updateStatus(currentClusterId, 'flagged')

    // Find all cluster members; sort ascending by createdAt so index 0 is the oldest
    const members = await tx.clusters.listMembers(currentClusterId)
    members.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
    const oldestId = members[0]?.id

    // Freeze all released grants in the cluster (sets frozen_at via the port method),
    // then immediately unfreeze the oldest member's grants so they are not penalized.
    // This avoids calling setStatus() per grant, which does not set frozen_at in
    // the Postgres implementation.
    // Shadow mode flags the group and records the verdict but leaves every grant as it is.
    if (mode === 'enforce') await tx.grants.freezeForCluster(currentClusterId, appId)

    // Collect frozen grant IDs for non-oldest members
    for (const member of mode === 'enforce' ? members : []) {
      const memberGrants = await tx.grants.listForAccount(appId, member.id)
      const justFrozen = memberGrants.filter((g) => g.status === 'frozen')

      if (member.id === oldestId) {
        // Unfreeze the oldest member's grants -- they are the legitimate user
        for (const grant of justFrozen) {
          await tx.grants.unfreeze(grant.id)
        }
      } else {
        for (const grant of justFrozen) {
          frozenGrantIds.push(grant.id)
        }
        // Credits still waiting to release (allow_reduced delay, step_up verification)
        // would otherwise release later and pay out the farm. Freeze them too.
        for (const grant of memberGrants) {
          if (grant.status === 'pending') {
            await tx.grants.setStatus(grant.id, 'frozen')
            frozenGrantIds.push(grant.id)
          }
        }
      }
    }

    forcedTier = 'hold'
    forcedReasons.push({
      code: ReasonCode.CLUSTER_ABUSE,
      category: 'IDENTITY',
      points: 0,
      description: 'Account joined a flagged farm cluster via a verified hard signal',
    })

    // Record a late_signal decision for the joining account
    const hasAbuse = members.length >= 3
    const scorerOutput = computeScore({ signals: signalScores, hasClusterAbuse: hasAbuse })
    const decisionTier: DecisionTier = 'hold'
    const durationMs = Date.now() - startTime

    await tx.decisions.insert({
      appId,
      accountId,
      trigger: 'late_signal',
      phase: 'sync',
      decision: decisionTier,
      scoringModelVersion: SCORING_MODEL_VERSION,
      reasons: [...forcedReasons, ...scorerOutput.reasons],
      rawScore: scorerOutput.rawScore,
      finalScore: scorerOutput.finalScore,
      mode,
      durationMs,
    })

    // Keep the account row in step with the decision so dashboards and guard() see the hold.
    await tx.accounts.updateRiskScore(
      accountId,
      Math.max(scorerOutput.finalScore, TIER_THRESHOLDS.HOLD_MIN),
      decisionTier,
    )
  }

  // Step 5: cluster cap rule (on top of the farm rule)
  let frozen = frozenGrantIds.length > 0

  if (currentClusterId) {
    const finalCluster = await tx.clusters.getById(currentClusterId)
    if (finalCluster && finalCluster.memberCount > clusterCap) {
      if (finalCluster.status !== 'flagged') {
        await tx.clusters.updateStatus(currentClusterId, 'flagged')
      }
      if (mode === 'enforce') {
        await tx.grants.freezeForCluster(currentClusterId, appId)
        frozen = true
      }
      if (!forcedTier) {
        forcedTier = 'hold'
        forcedReasons.push({
          code: ReasonCode.CLUSTER_OVERSIZED,
          category: 'IDENTITY',
          points: 0,
          description: `Cluster exceeded the ${clusterCap}-member cap; pending review`,
        })
      }
    }
  }

  // Compute final score and tier for the return value
  const hasAbuseFinal = currentClusterId
    ? ((await tx.clusters.getById(currentClusterId))?.memberCount ?? 0) >= 3
    : false
  const scorerOutput = computeScore({ signals: signalScores, hasClusterAbuse: hasAbuseFinal })
  const tier = forcedTier ?? scoreToTier(scorerOutput.finalScore)
  const reasons: DecisionReason[] = [...forcedReasons, ...scorerOutput.reasons]

  return {
    merged,
    frozen,
    clusterId: currentClusterId ?? null,
    frozenGrantIds,
    tier,
    score: scorerOutput.finalScore,
    reasons,
  }
}
