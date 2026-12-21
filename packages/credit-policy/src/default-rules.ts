import type { CreditPolicyConfig, TierGrantRule, TierGrantRules } from '@freemium-guard/shared'

/**
 * Static DEFAULT_TIER_RULES based on defaultGrantAmount=1000 (the config default).
 * Import createCreditPolicy() if you need rules derived from a custom defaultGrantAmount.
 */
export const DEFAULT_TIER_RULES: TierGrantRules = {
  /** Full amount, released immediately, standard model. */
  allow: {
    amount: 1000,
    delayHours: 0,
    dailyCap: null,
    modelTier: 'standard',
    expiresInDays: null,
    requiresVerification: null,
  } satisfies TierGrantRule,
  /** 50% amount, 24h delay, daily cap 25% of base, reduced model, expires in 30 days. */
  allow_reduced: {
    amount: 500,
    delayHours: 24,
    dailyCap: 250,
    modelTier: 'reduced',
    expiresInDays: 30,
    requiresVerification: null,
  } satisfies TierGrantRule,
  /** Full amount pending until otp_or_card verification, standard model, expires in 7 days. */
  step_up: {
    amount: 1000,
    delayHours: 0,
    dailyCap: null,
    modelTier: 'standard',
    expiresInDays: 7,
    requiresVerification: 'otp_or_card',
  } satisfies TierGrantRule,
  /** Full amount pending until human review approves, cheapest model, expires in 7 days. */
  hold: {
    amount: 1000,
    delayHours: 0,
    dailyCap: null,
    modelTier: 'cheapest',
    expiresInDays: 7,
    requiresVerification: null,
  } satisfies TierGrantRule,
  /** No grant created. */
  deny: {
    amount: 0,
    delayHours: 0,
    dailyCap: null,
    modelTier: 'cheapest',
    expiresInDays: null,
    requiresVerification: null,
  } satisfies TierGrantRule,
}

/**
 * Build default tier rules from a live CreditPolicyConfig.
 * Amounts are scaled relative to config.defaultGrantAmount.
 */
export function buildDefaultRules(config: CreditPolicyConfig): TierGrantRules {
  const base = config.defaultGrantAmount
  return {
    allow: {
      amount: base,
      delayHours: 0,
      dailyCap: null,
      modelTier: 'standard',
      expiresInDays: null,
      requiresVerification: null,
    },
    allow_reduced: {
      amount: Math.round(base * 0.5),
      delayHours: 24,
      dailyCap: Math.round(base * 0.25),
      modelTier: 'reduced',
      expiresInDays: 30,
      requiresVerification: null,
    },
    step_up: {
      amount: base,
      delayHours: 0,
      dailyCap: null,
      modelTier: 'standard',
      expiresInDays: 7,
      requiresVerification: 'otp_or_card',
    },
    hold: {
      amount: base,
      delayHours: 0,
      dailyCap: null,
      modelTier: 'cheapest',
      expiresInDays: 7,
      requiresVerification: null,
    },
    deny: {
      amount: 0,
      delayHours: 0,
      dailyCap: null,
      modelTier: 'cheapest',
      expiresInDays: null,
      requiresVerification: null,
    },
  }
}
