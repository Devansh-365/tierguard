/**
 * Decision tier score thresholds (section 3.8).
 * Scores are integers in [0, 100] derived from the noisy-OR scoring model.
 */
export const TIER_THRESHOLDS = {
  /** score 0-39: full benefit granted */
  ALLOW_MAX: 39,
  /** score 40-59: reduced benefit (lower model tier, smaller grant) */
  ALLOW_REDUCED_MIN: 40,
  ALLOW_REDUCED_MAX: 59,
  /** score 60-79: step-up challenge required (phone OTP, card auth) */
  STEP_UP_MIN: 60,
  STEP_UP_MAX: 79,
  /** score 80-89: hold for human review */
  HOLD_MIN: 80,
  HOLD_MAX: 89,
  /** score 90-100: deny */
  DENY_MIN: 90,
} as const

/**
 * Linkage gate: if no IDENTITY or DEVICE linkage and no VELOCITY or hard rule
 * fired, the final score is capped at this value (section 3.4 step 4).
 */
export const LINKAGE_GATE_CAP = 60

/**
 * Shared-browser floor. When this many accounts (including the new one) carry the same
 * device cookie, the score is raised to at least the step-up threshold. Two accounts on
 * one browser (a shared family laptop) stay below it.
 */
export const DEVICE_SHARE_STEP_UP_AT = 3

/** When this many accounts carry the same device cookie, the score is raised to at least hold. */
export const DEVICE_SHARE_HOLD_AT = 5

/** Default burst rate limit: max signups sharing one hard signal per window. */
export const BURST_RATE_LIMIT_DEFAULT = 10

/** Default burst window in seconds. */
export const BURST_WINDOW_SECONDS = 60

/** Default cluster member cap before flagging (UD7). */
export const CLUSTER_CAP_DEFAULT = 50

/** Hours after freezing before automatic clawback executes (UD5). */
export const CLAWBACK_HOURS = 48

/** Minutes before the reconciler re-checks a fresh cluster merge (CR2). */
export const MERGE_RECHECK_MINUTES = 15

/** Default evaluate() hard timeout in milliseconds (section 3.6). */
export const EVALUATE_TIMEOUT_MS = 200

/** Default queue poll interval in milliseconds (section 3.15). */
export const QUEUE_POLL_INTERVAL_MS = 5000

/** Signal last_seen throttle: only update if stale by this many hours. */
export const SIGNAL_LAST_SEEN_THROTTLE_HOURS = 6

/** Default retention period in days (12 months). */
export const DEFAULT_RETENTION_DAYS = 365

/** Current scoring model version string. */
export const SCORING_MODEL_VERSION = '1.1.0'
