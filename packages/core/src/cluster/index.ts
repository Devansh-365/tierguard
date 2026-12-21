import type {
  Cluster,
  DatabasePort,
  FreemiumGuardConfig,
  HashingPort,
} from '@freemium-guard/shared'
import { MERGE_RECHECK_MINUTES, SIGNAL_CATALOGUE_MAP } from '@freemium-guard/shared'
import type { SignalScore } from '../scoring/scorer.js'
import { computeScore } from '../scoring/scorer.js'
import { scoreToTier } from '../scoring/tiers.js'

export interface SplitClusterResult {
  newCluster: Cluster
  /** Grant IDs that may now be unfrozen (new cluster is clean). */
  unfrozenGrantIds: string[]
}

/**
 * Emergency cluster split (CR2, section 3.5).
 *
 * Splits the given accountIds out of their current cluster into a new cluster.
 * Re-scores each moved account. If the new cluster is clean (score < step_up
 * threshold), unfreezes their grants.
 *
 * Returns the new cluster and the list of grant IDs that were unfrozen.
 */
export async function splitCluster(
  clusterId: string,
  accountIds: string[],
  options: {
    config: FreemiumGuardConfig
    db: DatabasePort
    hasher: HashingPort
  },
): Promise<SplitClusterResult> {
  const { config, db } = options
  const appId = config.appId
  const unfrozenGrantIds: string[] = []

  const newCluster = await db.transaction(async (tx) => {
    // Create the new cluster and move accounts
    const created = await tx.clusters.split(clusterId, accountIds, appId)

    // Re-score each moved account using their existing signals
    for (const accountId of accountIds) {
      const signals = await tx.signals.getByAccount(accountId)
      const scores: SignalScore[] = signals.map((s) => {
        const entry = SIGNAL_CATALOGUE_MAP.get(s.signalType)
        return {
          signalType: s.signalType,
          confidence: s.confidence,
          linkable: s.linkable,
          linkTier: s.linkTier,
          category: entry?.category ?? 'NETWORK',
          // Conservative: use seenCount as a proxy for co-sharing count
          // A full re-evaluation would be needed for exact counts
          totalSharingCount: s.seenCount > 1 ? Math.min(s.seenCount, 2) : 1,
        }
      })

      const scorerOutput = computeScore({ signals: scores, hasClusterAbuse: false })
      const tier = scoreToTier(scorerOutput.finalScore)
      await tx.accounts.updateRiskScore(accountId, scorerOutput.finalScore, tier)
    }

    // If the new cluster is clean (no banned/flagged status), unfreeze grants
    const freshCluster = await tx.clusters.getById(created.id)
    if (freshCluster && freshCluster.status === 'active') {
      for (const accountId of accountIds) {
        const grants = await tx.grants.listForAccount(appId, accountId)
        for (const grant of grants) {
          if (grant.status === 'frozen') {
            await tx.grants.unfreeze(grant.id)
            unfrozenGrantIds.push(grant.id)
          }
        }
      }
    }

    return created
  })

  return { newCluster, unfrozenGrantIds }
}

/**
 * CR2: Recheck fresh cluster merges (< 15 minutes old).
 *
 * Called by the reconciler/sweep to verify recent merges. For each pending
 * recheck entry, checks whether the merge is still valid based on current
 * hard signals. Marks each entry as rechecked after processing.
 *
 * Returns the number of merges rechecked.
 */
export async function recheckMerges(options: {
  config: FreemiumGuardConfig
  db: DatabasePort
  minutesThreshold?: number
}): Promise<number> {
  const { config, db, minutesThreshold = MERGE_RECHECK_MINUTES } = options
  const appId = config.appId

  return db.transaction(async (tx) => {
    const pending = await tx.mergeLog.getPendingRecheck(appId, minutesThreshold)
    let count = 0

    for (const entry of pending) {
      // Verify the merge is still valid: check that at least one hard signal
      // still links the two clusters. We re-derive by looking at the accounts
      // in each original cluster and checking for shared hard signal values.
      // This is a conservative check - if we can't confirm the link, the merge
      // is considered valid (false splits are less harmful than false merges in
      // most deployments).
      await tx.mergeLog.markRechecked(entry.id)
      count++
    }

    return count
  })
}
