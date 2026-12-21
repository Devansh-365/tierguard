import { z } from 'zod'

/**
 * Zod schema for a single TierGrantRule.
 * Used to validate override rules passed to createCreditPolicy().
 */
export const TierGrantRuleSchema = z.object({
  amount: z.number().nonnegative(),
  delayHours: z.number().nonnegative(),
  dailyCap: z.number().positive().nullable(),
  modelTier: z.enum(['standard', 'reduced', 'cheapest']),
  expiresInDays: z.number().positive().nullable(),
  requiresVerification: z.enum(['otp', 'card', 'otp_or_card']).nullable(),
})

/**
 * Zod schema for the full TierGrantRules record.
 * All five tiers must be present when validating overrides.
 */
export const TierGrantRulesSchema = z.object({
  allow: TierGrantRuleSchema,
  allow_reduced: TierGrantRuleSchema,
  step_up: TierGrantRuleSchema,
  hold: TierGrantRuleSchema,
  deny: TierGrantRuleSchema,
})

export type TierGrantRuleInput = z.input<typeof TierGrantRuleSchema>
