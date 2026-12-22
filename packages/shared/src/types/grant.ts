/**
 * Grant status lifecycle (section 3.7, UD5).
 * pending -> released -> consumed | expired | frozen -> clawed_back
 * frozen -> released (if appeal approved)
 */
export type GrantStatus = 'pending' | 'released' | 'consumed' | 'expired' | 'frozen' | 'clawed_back'

/**
 * A credit grant issued to an account after a positive evaluation.
 * Uniqueness: (appId, accountId, benefitType, grantPeriod, decisionId)
 * allows monthly refreshes (different grantPeriod) and promo stacking
 * (different decisionId). Retries are deduped via idempotency_key on decisions.
 */
export interface Grant {
  readonly id: string
  readonly appId: string
  readonly accountId: string
  /** e.g. 'trial', 'credits', 'referral', 'promo' */
  readonly benefitType: string
  /** 'YYYY-MM' for monthly grants, null for one-time grants */
  readonly grantPeriod: string | null
  readonly amount: number
  readonly currency: string
  readonly status: GrantStatus
  readonly releasedAt: Date | null
  /** When a pending grant becomes spendable (delayed grants). Null means release immediately on insert by the caller. */
  readonly releaseAt: Date | null
  readonly frozenAt: Date | null
  readonly clawbackAt: Date | null
  readonly expiresAt: Date | null
  readonly dailyCap: number | null
  /** Current day's spend; reset on date change via atomic UPDATE */
  readonly dailySpent: number
  /** Date of last dailySpent update (ISO date string 'YYYY-MM-DD') */
  readonly dailySpentDate: string | null
  /** Routing tier for AI model selection */
  readonly modelTier: 'standard' | 'reduced' | 'cheapest' | null
  /** Remaining credits; decremented atomically by recordSpend */
  readonly remaining: number
  /** Links back to the decision that created this grant */
  readonly decisionId: string | null
  readonly createdAt: Date
}

/** Data needed to insert a grant row. */
export interface InsertGrantData {
  appId: string
  accountId: string
  benefitType: string
  grantPeriod?: string | null
  amount: number
  currency?: string
  dailyCap?: number | null
  modelTier?: 'standard' | 'reduced' | 'cheapest' | null
  expiresAt?: Date | null
  decisionId?: string | null
  /** For delayed grants: when releaseDue() should flip pending to released. */
  releaseAt?: Date | null
}

/** Parameters for the atomic decrement operation (CR6). */
export interface AtomicDecrementParams {
  appId: string
  accountId: string
  benefitType: string
  cost: number
}

/** Result of a successful atomic decrement. */
export interface AtomicDecrementResult {
  readonly remaining: number
  readonly dailySpent: number
  /** The daily cap configured on the grant, or null if none. */
  readonly dailyCap: number | null
}
