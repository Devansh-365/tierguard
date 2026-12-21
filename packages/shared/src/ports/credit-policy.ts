import type { DecisionReason, DecisionTier } from '../types/decision.js'

/** AI model routing tier attached to a grant. */
export type ModelTier = 'standard' | 'reduced' | 'cheapest'

/** How a step_up account proves it is a real, new person. */
export type VerificationRequirement = 'otp' | 'card' | 'otp_or_card' | null

/** What one decision tier earns. Owned and defaulted by @freemium-guard/credit-policy. */
export interface TierGrantRule {
  /** Credits granted. 0 means no grant row is created. */
  amount: number
  /** Hours before the grant is released. 0 releases immediately. */
  delayHours: number
  /** Max credits spendable per UTC day. Null means no daily cap. */
  dailyCap: number | null
  modelTier: ModelTier
  /** Days until unspent credits expire. Null means never. */
  expiresInDays: number | null
  /** Credits stay pending until this verification succeeds. */
  requiresVerification: VerificationRequirement
}

export type TierGrantRules = Record<DecisionTier, TierGrantRule>

export interface GrantPlanInput {
  appId: string
  accountId: string
  tier: DecisionTier
  score: number
  reasons: readonly DecisionReason[]
  benefitType: string
  /** 'YYYY-MM' for monthly grants, null for one-time grants. */
  grantPeriod: string | null
  now: Date
}

/**
 * The credit decision for one evaluation. Core turns this into an
 * InsertGrantData row (when status is not 'none') inside the same transaction.
 */
export interface GrantPlan {
  benefitType: string
  amount: number
  /** 'none': no grant row. 'pending': delayed or awaiting verification. 'released': spendable now. */
  status: 'none' | 'pending' | 'released'
  /** Set when status is 'pending' because of a delay. */
  releaseAt: Date | null
  dailyCap: number | null
  modelTier: ModelTier
  expiresAt: Date | null
  grantPeriod: string | null
  requiresVerification: VerificationRequirement
}

/**
 * Seam between @freemium-guard/core (evaluate) and @freemium-guard/credit-policy.
 * Core receives an implementation via options; credit-policy exports createCreditPolicy() returning one.
 * planGrant must be pure and synchronous (no I/O).
 */
export interface CreditPolicyEngine {
  planGrant(input: GrantPlanInput): GrantPlan
}
