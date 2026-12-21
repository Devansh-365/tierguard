import type { EvaluationMode } from '../types/decision.js'

/**
 * Scoring configuration overrides.
 * All values have sensible defaults; only override if you understand the tradeoffs.
 */
export interface ScoringConfig {
  /** Hard timeout for evaluate() in ms. Default: 200. */
  evaluateTimeoutMs: number
  /** Burst rate limit: max signups sharing one hard-signal value in the window. Default: 10. */
  burstRateLimit: number
  /** Burst window in seconds. Default: 60. */
  burstWindowSeconds: number
  /** Cluster member cap before flagging and freezing. Default: 50. */
  clusterCap: number
  /** Current HMAC key version for new hashes. Default: 1. */
  hmacKeyVersion: number
}

/**
 * Credit policy configuration.
 * Defines how grants are issued, what happens on freeze, and when clawback runs.
 */
export interface CreditPolicyConfig {
  /** Hours until frozen credits are automatically clawed back unless appealed. Default: 48. */
  clawbackHours: number
  /**
   * What happens when evaluate() fails (timeout or DB error).
   * 'open': grant benefits and log the failure (fail open).
   * 'closed': deny benefits until evaluate() succeeds (fail closed).
   * Default: 'open'.
   */
  failureMode: 'open' | 'closed'
  /** Default grant amount for new accounts (may be overridden per tier). Default: 1000. */
  defaultGrantAmount: number
  /** Whether credits use the 'credits' currency or a custom unit. Default: 'credits'. */
  currency: string
}

/**
 * Queue configuration (only relevant when twoPhase: true).
 */
export interface QueueConfig {
  /** Poll interval in ms for the Postgres queue worker. Default: 5000. */
  pollIntervalMs: number
  /** Max jobs dequeued per poll. Default: 10. */
  batchSize: number
  /** Max retries before a job is marked dead. Default: 3. */
  maxAttempts: number
}

/**
 * Top-level FreemiumGuard configuration (Patch 6 / WP0 deliverable).
 */
export interface FreemiumGuardConfig {
  /** Host app identifier. Default: 'default'. */
  appId: string
  /**
   * HMAC secret for hashing PII. REQUIRED.
   * Generate with: `openssl rand -hex 32`
   */
  hmacSecret: string
  /**
   * Database connection URL. Required for the db-postgres adapter.
   * Use a PgBouncer transaction-mode URL for production.
   */
  databaseUrl?: string
  /**
   * Operating mode. 'shadow' logs decisions without enforcing them.
   * Default: 'shadow' on first install (safe by default).
   */
  mode: EvaluationMode
  /**
   * When false (default), all evaluation is synchronous (single-phase).
   * When true, enables async enrichment via the queue package.
   */
  twoPhase: boolean
  /** Scoring configuration. All fields have defaults. */
  scoring: ScoringConfig
  /** Credit policy configuration. All fields have defaults. */
  creditPolicy: CreditPolicyConfig
  /** Queue configuration (only used when twoPhase: true). */
  queue: QueueConfig
  /** Retention period in days. Default: 365. */
  retentionDays: number
}
