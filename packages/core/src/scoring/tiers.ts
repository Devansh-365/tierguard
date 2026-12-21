import type { DecisionTier } from '@freemium-guard/shared'
import { TIER_THRESHOLDS } from '@freemium-guard/shared'

/**
 * Map a numeric risk score (0-100) to a decision tier.
 * Thresholds are sourced from @freemium-guard/shared constants.
 */
export function scoreToTier(score: number): DecisionTier {
  if (score >= TIER_THRESHOLDS.DENY_MIN) return 'deny'
  if (score >= TIER_THRESHOLDS.HOLD_MIN) return 'hold'
  if (score >= TIER_THRESHOLDS.STEP_UP_MIN) return 'step_up'
  if (score >= TIER_THRESHOLDS.ALLOW_REDUCED_MIN) return 'allow_reduced'
  return 'allow'
}
