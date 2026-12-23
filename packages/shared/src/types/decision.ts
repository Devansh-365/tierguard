import type { SignalCategory } from './signal.js'

/**
 * The five decision tiers (section 3.8).
 * allow: score 0-39
 * allow_reduced: score 40-59
 * step_up: score 60-79
 * hold: score 80-89
 * deny: score 90-100
 */
export type DecisionTier = 'allow' | 'allow_reduced' | 'step_up' | 'hold' | 'deny'

/** What triggered this evaluation. */
export type DecisionTrigger =
  | 'signup'
  | 'benefit_claim'
  | 'spend_check'
  | 'periodic_sweep'
  | 'manual'
  | 'async_rescore'
  | 'late_signal'

/** Whether evaluation happened synchronously or asynchronously. */
export type EvaluationPhase = 'sync' | 'async'

/** Operating mode: enforce acts on decisions; shadow logs only. */
export type EvaluationMode = 'enforce' | 'shadow'

/**
 * A single reason code contributing to a decision.
 * Included in every DecisionResponse for explainability (GDPR Art. 22).
 */
export interface DecisionReason {
  readonly code: ReasonCode
  readonly category: SignalCategory | 'SYSTEM'
  readonly points: number
  readonly description: string
}

/**
 * Reason codes for decision explanations and GuardResult.reason.
 */
export enum ReasonCode {
  // Identity signals
  OAUTH_SUB_MATCH = 'OAUTH_SUB_MATCH',
  CARD_FINGERPRINT_MATCH = 'CARD_FINGERPRINT_MATCH',
  EMAIL_NORM_MATCH = 'EMAIL_NORM_MATCH',
  PHONE_MATCH = 'PHONE_MATCH',
  // Device signals
  DEVICE_COOKIE_MATCH = 'DEVICE_COOKIE_MATCH',
  DEVICE_SHARED = 'DEVICE_SHARED',
  FINGERPRINT_MATCH = 'FINGERPRINT_MATCH',
  BOTD_AUTOMATION = 'BOTD_AUTOMATION',
  STYTCH_VISITOR_MATCH = 'STYTCH_VISITOR_MATCH',
  // Network signals
  IP_MATCH = 'IP_MATCH',
  IP_V6_64_MATCH = 'IP_V6_64_MATCH',
  ASN_DATACENTER = 'ASN_DATACENTER',
  USER_AGENT_MATCH = 'USER_AGENT_MATCH',
  // Payment signals
  CARD_BIN_MATCH = 'CARD_BIN_MATCH',
  BILLING_ADDRESS_MATCH = 'BILLING_ADDRESS_MATCH',
  // Email signals
  EMAIL_STEM_SIMILARITY = 'EMAIL_STEM_SIMILARITY',
  // External signals
  RADAR_MULTI_ACCOUNT = 'RADAR_MULTI_ACCOUNT',
  // Cluster signals
  CLUSTER_ABUSE = 'CLUSTER_ABUSE',
  CLUSTER_OVERSIZED = 'CLUSTER_OVERSIZED',
  CLUSTER_BANNED = 'CLUSTER_BANNED',
  // Rate limiting
  BURST_RATE_LIMIT = 'BURST_RATE_LIMIT',
  // Credit state
  INSUFFICIENT_CREDITS = 'INSUFFICIENT_CREDITS',
  GRANT_EXPIRED = 'GRANT_EXPIRED',
  GRANT_FROZEN = 'GRANT_FROZEN',
  DAILY_CAP_REACHED = 'DAILY_CAP_REACHED',
  // System
  SYSTEM_EVALUATION_FAILED = 'SYSTEM_EVALUATION_FAILED',
  SYSTEM_TIMEOUT = 'SYSTEM_TIMEOUT',
  // Admin
  MANUAL_OVERRIDE = 'MANUAL_OVERRIDE',
}

/**
 * A persisted decision row (monthly partitioned in Postgres).
 */
export interface Decision {
  readonly id: string
  readonly appId: string
  readonly accountId: string
  readonly trigger: DecisionTrigger
  readonly phase: EvaluationPhase
  readonly decision: DecisionTier
  readonly scoringModelVersion: string
  readonly reasons: readonly DecisionReason[]
  readonly rawScore: number
  readonly finalScore: number
  readonly creditPolicy: Record<string, unknown> | null
  readonly mode: EvaluationMode
  readonly failureMode: string | null
  readonly idempotencyKey: string | null
  readonly durationMs: number
  readonly createdAt: Date
}

/**
 * The response returned by evaluate() to the host application.
 * Includes the decision, score, reasons, and credit policy outcome.
 */
export interface DecisionResponse {
  readonly decisionId: string
  /**
   * Internal account UUID. Pass this (or the externalId) to guard and record-spend.
   * Null only when evaluation failed before account creation (fail-open / fail-closed).
   */
  readonly accountId: string | null
  readonly tier: DecisionTier
  readonly score: number
  readonly reasons: readonly DecisionReason[]
  readonly phase: EvaluationPhase
  readonly evaluationDurationMs: number
  readonly mode: EvaluationMode
  /** Summary of the credit grant that was created, if any. */
  readonly grant: GrantSummary | null
  /** Set when evaluation failed and failureMode='open'. */
  readonly error: string | null
  /**
   * Shadow mode only: what enforce mode would have decided. The top-level tier is always
   * 'allow' in shadow mode, so log this field to see what tierguard would have done.
   * Null or absent in enforce mode.
   */
  readonly shadow?: ShadowVerdict | null
}

/** The verdict shadow mode recorded but did not act on. */
export interface ShadowVerdict {
  readonly tier: DecisionTier
  readonly score: number
  readonly reasons: readonly DecisionReason[]
}

/** Minimal grant info included in a DecisionResponse. */
export interface GrantSummary {
  readonly grantId: string
  readonly amount: number
  readonly benefitType: string
  readonly status: string
  readonly isNew: boolean
}

/** Data needed to insert a Decision row. */
export interface InsertDecisionData {
  appId: string
  accountId: string
  trigger: DecisionTrigger
  phase: EvaluationPhase
  decision: DecisionTier
  scoringModelVersion: string
  reasons: DecisionReason[]
  rawScore: number
  finalScore: number
  creditPolicy?: Record<string, unknown> | null
  mode: EvaluationMode
  failureMode?: string | null
  idempotencyKey?: string | null
  durationMs: number
}
