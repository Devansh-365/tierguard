/**
 * Result returned by guard() and spendCheck() (section 3.7, CR6).
 * Called before each AI call, API request, or credit-consuming action.
 */
export interface GuardResult {
  readonly allowed: boolean
  readonly remainingCredits: number
  readonly dailyRemaining: number
  readonly modelTier: 'standard' | 'reduced' | 'cheapest'
  /** Set when not allowed; indicates why. */
  readonly reason:
    | 'DAILY_CAP_REACHED'
    | 'GRANT_EXPIRED'
    | 'GRANT_FROZEN'
    | 'CLUSTER_BANNED'
    | 'INSUFFICIENT_CREDITS'
    | 'NO_GRANT'
    | null
}

/** Sweep lease for pooler-safe sweep coordination. */
export interface SweepLease {
  readonly id: string
  readonly owner: string | null
  readonly startedAt: Date | null
  readonly expiresAt: Date
  readonly cursorState: Record<string, unknown> | null
}

/** Retention configuration per app. */
export interface RetentionConfig {
  readonly appId: string
  readonly retentionDays: number
}
