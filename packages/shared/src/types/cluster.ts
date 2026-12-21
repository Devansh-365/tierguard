/**
 * Cluster status values.
 * active: Normal operation.
 * flagged: Exceeded the member cap; pending human review.
 * frozen: Credits frozen, awaiting review or clawback.
 * reviewed: Manually reviewed (clean).
 * banned: All accounts in cluster are banned.
 * approved: Explicitly approved by a human reviewer (overrides flagged/frozen).
 */
export type ClusterStatus = 'active' | 'flagged' | 'frozen' | 'reviewed' | 'banned' | 'approved'

/**
 * A cluster groups accounts that share at least one hard signal.
 * Maintained via incremental union-find on hard signals at write time.
 */
export interface Cluster {
  readonly id: string
  readonly appId: string
  readonly memberCount: number
  readonly maxScore: number | null
  readonly status: ClusterStatus
  readonly reviewedBy: string | null
  readonly reviewedAt: Date | null
  readonly frozenAt: Date | null
  readonly createdAt: Date
  readonly updatedAt: Date
}

/**
 * A log entry for every cluster merge operation.
 * Used for the 15-minute re-check of fresh merges (CR2).
 */
export interface MergeLogEntry {
  readonly id: string
  readonly appId: string
  readonly clusterA: string
  readonly clusterB: string
  readonly mergedInto: string
  /** The signal_type that caused the merge. */
  readonly triggerSignal: string
  readonly mergedAt: Date
  /** Null until the 15-minute re-check reconciler runs. */
  readonly recheckedAt: Date | null
}
