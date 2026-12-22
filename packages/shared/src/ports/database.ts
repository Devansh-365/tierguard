import type { Account, AccountStatus, UpsertAccountData } from '../types/account.js'
import type { Appeal, AppealStatus, InsertAppealData } from '../types/appeal.js'
import type {
  AsyncJob,
  AsyncJobStatus,
  DequeueOptions,
  EnqueueJobData,
} from '../types/async-job.js'
import type { ChallengeToken, InsertChallengeTokenData } from '../types/challenge.js'
import type { Cluster, ClusterStatus, MergeLogEntry } from '../types/cluster.js'
import type { Decision, DecisionTier, InsertDecisionData } from '../types/decision.js'
import type {
  AtomicDecrementParams,
  AtomicDecrementResult,
  Grant,
  GrantStatus,
  InsertGrantData,
} from '../types/grant.js'
import type { RetentionConfig, SweepLease } from '../types/guard-result.js'
import type { InsertAuditData, McpAuditEntry } from '../types/mcp-audit.js'
import type { Signal, SignalType, UpsertSignalData } from '../types/signal.js'

// ---------------------------------------------------------------------------
// Transaction-scoped operation interfaces
// ---------------------------------------------------------------------------

/** Account operations within a transaction. */
export interface TxAccounts {
  /** Upsert an account by (appId, externalId). Returns the final row. */
  upsert(data: UpsertAccountData): Promise<Account>
  getById(id: string): Promise<Account | null>
  getByExternalId(appId: string, externalId: string): Promise<Account | null>
  updateCluster(accountId: string, clusterId: string | null): Promise<void>
  updateRiskScore(accountId: string, score: number, tier: DecisionTier): Promise<void>
  setStatus(accountId: string, status: AccountStatus): Promise<void>
  /**
   * Find all accounts sharing a given normalized email hash.
   * Used by the MCP search_accounts tool and CLI account lookup.
   */
  listByEmailHash(appId: string, emailNormHash: string): Promise<Account[]>
}

/** Signal operations within a transaction. */
export interface TxSignals {
  /**
   * Upsert a signal observation for an account.
   * On conflict (appId, signalType, valueHash, accountId): update last_seen
   * only if >6h stale, increment seen_count.
   */
  upsert(data: UpsertSignalData): Promise<Signal>
  /**
   * Batch upsert all signals for a signup in one multi-row
   * INSERT ... ON CONFLICT ... RETURNING statement.
   * Preserves the same conflict semantics as upsert().
   * Returns the rows in the same order as the input array.
   */
  upsertMany(data: UpsertSignalData[]): Promise<Signal[]>
  /**
   * Find accounts co-sharing this exact (appId, signalType, valueHash) value.
   * Uses the fixed cardinality subquery (CR7): LIMIT cap+1 so callers can detect overflow.
   * Returns at most limit rows.
   */
  findCoSharing(
    appId: string,
    signalType: SignalType,
    valueHash: string,
    limit: number,
  ): Promise<Array<{ accountId: string }>>
  /**
   * Batch co-sharing lookup for multiple (signalType, valueHash, limit) tuples in
   * one round trip. Each entry applies its own LIMIT (cap+1). Returns a Map keyed
   * by `${signalType}:${valueHash}`.
   */
  findCoSharingMany(
    appId: string,
    queries: Array<{ signalType: SignalType; valueHash: string; limit: number }>,
  ): Promise<Map<string, Array<{ accountId: string }>>>
  /**
   * Count signups sharing this hard signal in the last windowSeconds (CR3 burst check).
   * Uses first_seen > now() - interval '${windowSeconds} seconds'.
   */
  countBurst(
    appId: string,
    signalType: SignalType,
    valueHash: string,
    windowSeconds: number,
  ): Promise<number>
  /**
   * Batch burst count for multiple hard signals in one round trip.
   * Returns a Map keyed by `${signalType}:${valueHash}` with the count for each.
   * Signals with zero matches are omitted from the map.
   */
  countBurstMany(
    appId: string,
    signals: Array<{ signalType: SignalType; valueHash: string }>,
    windowSeconds: number,
  ): Promise<Map<string, number>>
  getByAccount(accountId: string): Promise<Signal[]>
}

/** Advisory lock helpers (transaction-scoped, pooler-safe). */
export interface TxLocks {
  /**
   * Acquire a two-slot advisory lock scoped to (appId, signalKey).
   * Uses pg_advisory_xact_lock(hashtext(appId)::int, hashtext(signalKey)::int)
   * so separate apps sharing a database never contend on the same lock slot.
   * The lock is automatically released when the transaction ends.
   * Never call pg_advisory_lock (session-scoped) - incompatible with PgBouncer.
   */
  hardSignal(appId: string, signalKey: string): Promise<void>
  /**
   * Acquire advisory locks for multiple signal keys in one round trip.
   * signalKeys must already be sorted (stable order prevents deadlocks).
   * Equivalent to calling hardSignal() once per key but uses a single
   * UNNEST query so the network overhead is O(1) instead of O(N).
   */
  hardSignalMany(appId: string, signalKeys: string[]): Promise<void>
}

/** Cluster operations within a transaction. */
export interface TxClusters {
  create(appId: string): Promise<Cluster>
  getById(id: string): Promise<Cluster | null>
  /**
   * Merge fromId cluster into intoId: update all accounts in fromId to point
   * to intoId, update member_count, record in merge_log.
   */
  merge(fromId: string, intoId: string, appId: string, triggerSignal: SignalType): Promise<void>
  updateStatus(id: string, status: ClusterStatus): Promise<void>
  getForAccount(accountId: string): Promise<Cluster | null>
  list(
    appId: string,
    options?: { status?: ClusterStatus; limit?: number; offset?: number },
  ): Promise<Cluster[]>
  /**
   * List all accounts that belong to a cluster.
   * Used by MCP get_cluster, CLI cluster inspect, and server GET /v1/clusters/:id.
   */
  listMembers(clusterId: string): Promise<Account[]>
  /**
   * Split accounts out of clusterId into a brand-new cluster.
   * Returns the newly created cluster.
   */
  split(clusterId: string, accountIds: string[], appId: string): Promise<Cluster>
}

/** Merge log operations within a transaction. */
export interface TxMergeLog {
  insert(entry: Omit<MergeLogEntry, 'id' | 'mergedAt' | 'recheckedAt'>): Promise<MergeLogEntry>
  /**
   * Find merge log entries where recheckedAt IS NULL
   * and mergedAt > now() - interval '${minutes} minutes' (CR2).
   */
  getPendingRecheck(appId: string, minutes?: number): Promise<MergeLogEntry[]>
  markRechecked(id: string): Promise<void>
  /**
   * Find all merge log entries that involved this cluster (as source or target).
   * Used by the server GET /v1/clusters/:id/merges timeline endpoint.
   */
  listByCluster(clusterId: string): Promise<MergeLogEntry[]>
}

/** Parameters for decisions.list(). */
export interface ListDecisionsParams {
  appId: string
  mode?: 'enforce' | 'shadow'
  since: Date
  until?: Date
  limit?: number
  cursor?: string
}

/** Result for decisions.list(). */
export interface ListDecisionsResult {
  decisions: Decision[]
  nextCursor: string | null
}

/** Decision operations within a transaction. */
export interface TxDecisions {
  insert(data: InsertDecisionData): Promise<Decision>
  /** Idempotency: returns the existing decision if the key was already used. */
  findByIdempotencyKey(appId: string, key: string): Promise<Decision | null>
  getById(id: string): Promise<Decision | null>
  /**
   * List decisions with filtering and cursor-based pagination.
   * Used by fg shadow-report and the MCP shadow_report tool.
   */
  list(params: ListDecisionsParams): Promise<ListDecisionsResult>
}

/** Grant (credit ledger) operations within a transaction. */
export interface TxGrants {
  /**
   * Insert a grant row using ON CONFLICT DO NOTHING on the unique key
   * (appId, accountId, benefitType, grantPeriod, decisionId).
   * Returns { grant, isNew: false } if the row already existed (idempotent retry).
   */
  insert(data: InsertGrantData): Promise<{ grant: Grant; isNew: boolean }>
  getActive(appId: string, accountId: string, benefitType: string): Promise<Grant[]>
  /**
   * Atomic decrement (CR6):
   *   UPDATE fg_grants
   *   SET remaining = remaining - cost, daily_spent = ..., daily_spent_date = CURRENT_DATE
   *   WHERE ... AND remaining >= cost
   *   RETURNING remaining, daily_spent
   *
   * Returns null if no row matched (insufficient credits, frozen, expired).
   * Credits can NEVER go negative.
   */
  atomicDecrement(params: AtomicDecrementParams): Promise<AtomicDecrementResult | null>
  /**
   * Freeze all released grants (remaining > 0) for accounts in the given cluster.
   * Sets status='frozen', frozen_at=now(). Returns the count of grants frozen.
   */
  freezeForCluster(clusterId: string, appId: string): Promise<number>
  /**
   * Unfreeze all frozen grants for accounts in a cluster (used by approve flow).
   * Returns the count of grants unfrozen.
   */
  unfreezeForCluster(clusterId: string): Promise<number>
  unfreeze(grantId: string): Promise<void>
  setStatus(grantId: string, status: GrantStatus): Promise<void>
  getById(id: string): Promise<Grant | null>
  listForAccount(appId: string, accountId: string): Promise<Grant[]>
  /**
   * Fetch all grants for an account joined with the account's cluster status in
   * one round trip. Used by guard() to combine what was previously two queries
   * (clusters.getForAccount + grants.listForAccount) into one.
   */
  listForAccountWithClusterStatus(
    appId: string,
    accountId: string,
  ): Promise<{ grants: Grant[]; clusterStatus: ClusterStatus | null }>
  /**
   * Like listForAccountWithClusterStatus but resolves the account by externalId,
   * combining the accounts.getByExternalId lookup and the grants+cluster query into
   * a single round trip. Returns accountId=null when no account exists.
   */
  listForExternalIdWithClusterStatus(
    appId: string,
    externalId: string,
  ): Promise<{ accountId: string | null; grants: Grant[]; clusterStatus: ClusterStatus | null }>
  /**
   * Process automatic clawbacks: for frozen grants where
   * frozen_at + clawbackHours < cutoffTime and no pending appeal exists,
   * set status='clawed_back', clawback_at=now().
   * Returns the number of grants clawed back.
   */
  processClawbacks(cutoffTime: Date, appId: string): Promise<number>
  /**
   * Release delayed grants: pending grants with release_at <= now become
   * 'released' (released_at = now). Frozen or clawed back grants are never touched.
   * Returns the number released.
   */
  releaseDue(now: Date, appId: string): Promise<number>
}

/** Appeal operations within a transaction. */
export interface TxAppeals {
  insert(data: InsertAppealData): Promise<Appeal>
  getByGrant(grantId: string): Promise<Appeal[]>
  getByAccount(appId: string, accountId: string): Promise<Appeal[]>
  updateStatus(id: string, status: AppealStatus, reviewedBy?: string): Promise<void>
  hasPendingAppeal(grantId: string): Promise<boolean>
}

/** Challenge token operations within a transaction. */
export interface TxChallengeTokens {
  insert(data: InsertChallengeTokenData): Promise<ChallengeToken>
  get(token: string): Promise<ChallengeToken | null>
  /**
   * Mark token as consumed (sets consumedAt = now()).
   * Returns false if token not found or already consumed.
   */
  consume(token: string): Promise<boolean>
  cleanExpired(): Promise<number>
}

/** Async job queue operations within a transaction. */
export interface TxAsyncJobs {
  enqueue(data: EnqueueJobData): Promise<AsyncJob>
  /**
   * Dequeue jobs using FOR UPDATE SKIP LOCKED (Postgres-native concurrent queue).
   * Sets status='processing', locked_until=now()+lockDurationMs.
   * Only returns jobs where run_after IS NULL OR run_after <= now().
   * This ensures retry backoff is respected across all workers.
   */
  dequeue(options: DequeueOptions): Promise<AsyncJob[]>
  updateStatus(id: string, status: AsyncJobStatus, error?: string): Promise<void>
  /**
   * Reschedule a failed job for retry after a durable delay.
   * Sets run_after=runAfter, status='pending', clears locked_until.
   * Optionally records the error message from the failed attempt.
   * Any worker will honour the delay, eliminating the per-worker in-memory map.
   */
  reschedule(id: string, runAfter: Date, error?: string): Promise<void>
}

/** MCP audit log operations within a transaction. */
export interface TxAudit {
  insert(data: InsertAuditData): Promise<McpAuditEntry>
}

/** Retention and sweep operations within a transaction. */
export interface TxMaintenance {
  purgeDecisionsBefore(date: Date, appId: string): Promise<number>
  getRetentionConfig(appId: string): Promise<RetentionConfig | null>
  acquireSweepLease(owner: string, durationMs: number): Promise<boolean>
  releaseSweepLease(owner: string): Promise<void>
  getSweepLease(): Promise<SweepLease | null>
  updateSweepCursor(cursor: Record<string, unknown>): Promise<void>
}

// ---------------------------------------------------------------------------
// The main DatabasePort
// ---------------------------------------------------------------------------

/**
 * The full transaction-scoped database interface.
 * Every operation runs within the same database transaction for atomicity.
 */
export interface Tx {
  readonly accounts: TxAccounts
  readonly signals: TxSignals
  readonly locks: TxLocks
  readonly clusters: TxClusters
  readonly mergeLog: TxMergeLog
  readonly decisions: TxDecisions
  readonly grants: TxGrants
  readonly appeals: TxAppeals
  readonly challengeTokens: TxChallengeTokens
  readonly asyncJobs: TxAsyncJobs
  readonly audit: TxAudit
  readonly maintenance: TxMaintenance
}

/**
 * DatabasePort: the primary abstraction between the core engine and the database.
 *
 * All operations are transaction-scoped. The concrete implementation is in
 * packages/db-postgres. Tests use the in-memory implementation from
 * packages/shared/testing.
 *
 * Design constraints (section 3.16):
 * - No session advisory locks (pg_advisory_lock). Use pg_advisory_xact_lock only.
 * - No prepared statements.
 * - No LISTEN/NOTIFY.
 * - Compatible with PgBouncer transaction mode.
 */
export interface DatabasePort {
  /**
   * Run a function inside a database transaction.
   * On success: COMMIT. On error or exception: ROLLBACK.
   * The Tx object is only valid within the callback.
   */
  transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T>
  /**
   * Close the underlying connection pool (Postgres) or release resources.
   * Call this after CLI commands that open a DatabasePort so the process exits cleanly.
   * Optional: in-memory implementations are no-ops.
   */
  end?(): Promise<void>
}
