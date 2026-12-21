import type {
  CreditPolicyConfig,
  CreditPolicyEngine,
  GrantPlan,
  GrantPlanInput,
  TierGrantRules,
} from '@freemium-guard/shared'
import { buildDefaultRules } from './default-rules.js'
import { TierGrantRulesSchema } from './schema.js'

/**
 * Create a CreditPolicyEngine from a CreditPolicyConfig and optional per-tier overrides.
 *
 * The engine exposes a single pure synchronous method `planGrant` that core
 * calls inside the evaluate() transaction.
 *
 * Override rules are validated with Zod before use; invalid rules throw a ZodError.
 */
export function createCreditPolicy(
  config: CreditPolicyConfig,
  overrides?: Partial<TierGrantRules>,
): CreditPolicyEngine {
  const defaults = buildDefaultRules(config)

  let rules: TierGrantRules
  if (overrides) {
    const merged: TierGrantRules = {
      allow: overrides.allow ?? defaults.allow,
      allow_reduced: overrides.allow_reduced ?? defaults.allow_reduced,
      step_up: overrides.step_up ?? defaults.step_up,
      hold: overrides.hold ?? defaults.hold,
      deny: overrides.deny ?? defaults.deny,
    }
    // Validate the merged result with Zod
    rules = TierGrantRulesSchema.parse(merged) as TierGrantRules
  } else {
    rules = defaults
  }

  return {
    planGrant(input: GrantPlanInput): GrantPlan {
      return planGrantFromRules(rules, input)
    },
  }
}

/** Pure helper used by createCreditPolicy and testable independently. */
function planGrantFromRules(rules: TierGrantRules, input: GrantPlanInput): GrantPlan {
  const rule = rules[input.tier]

  // deny: no grant row created
  if (rule.amount === 0) {
    return {
      benefitType: input.benefitType,
      amount: 0,
      status: 'none',
      releaseAt: null,
      dailyCap: null,
      modelTier: rule.modelTier,
      expiresAt: null,
      grantPeriod: input.grantPeriod,
      requiresVerification: null,
    }
  }

  // Determine initial status
  let status: 'pending' | 'released' = 'released'
  let releaseAt: Date | null = null

  // step_up: pending until OTP or card verification
  if (rule.requiresVerification !== null) {
    status = 'pending'
  }

  // hold: pending until human review
  if (input.tier === 'hold') {
    status = 'pending'
  }

  // delayed grant (allow_reduced has 24h delay)
  if (rule.delayHours > 0) {
    status = 'pending'
    releaseAt = new Date(input.now.getTime() + rule.delayHours * 3_600_000)
  }

  const expiresAt =
    rule.expiresInDays !== null
      ? new Date(input.now.getTime() + rule.expiresInDays * 86_400_000)
      : null

  return {
    benefitType: input.benefitType,
    amount: rule.amount,
    status,
    releaseAt,
    dailyCap: rule.dailyCap,
    modelTier: rule.modelTier,
    expiresAt,
    grantPeriod: input.grantPeriod,
    requiresVerification: rule.requiresVerification,
  }
}
