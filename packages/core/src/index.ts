/**
 * @freemium-guard/core
 *
 * Scoring engine, cluster union-find, single-phase and two-phase evaluate(),
 * burst rate limit, anti-tamper challenge tokens, and the createFreemiumGuard facade.
 *
 * Usage:
 * ```typescript
 * import { createFreemiumGuard } from '@freemium-guard/core'
 *
 * const fg = createFreemiumGuard({ config, db, creditPolicy, hasher })
 * const decision = await fg.evaluate({ appId: 'myapp', externalId: userId, email })
 * ```
 */

export type { VerifyChallengeResult } from './challenge/tokens.js'
// Challenge tokens
export { issueChallenge, verifyChallenge } from './challenge/tokens.js'
export type { SplitClusterResult } from './cluster/index.js'
// Cluster operations
export { recheckMerges, splitCluster } from './cluster/index.js'
// Signal building (useful for custom integrations)
export { buildBuiltinSignals } from './evaluate/build-signals.js'
export type {
  RecordVerifiedSignalsParams,
  RecordVerifiedSignalsResult,
  VerifiedSignalInput,
} from './evaluate/record-verified-signals.js'
export {
  _recordVerifiedSignalsTx,
  recordVerifiedSignals,
} from './evaluate/record-verified-signals.js'
// Single-phase evaluate (exported for direct use without the facade)
export { evaluateSinglePhase } from './evaluate/single-phase.js'
// Two-phase evaluate (exported for direct use without the facade)
export { evaluateTwoPhase } from './evaluate/two-phase.js'
export type { CreateFreemiumGuardOptions, FreemiumGuardInstance } from './guard.js'
// Facade (primary API)
export { createFreemiumGuard, runPhase2 } from './guard.js'
export type { ScorerInput, ScorerOutput, SignalScore } from './scoring/scorer.js'
// Scoring (useful for custom integrations and testing)
export { computeScore } from './scoring/scorer.js'
export { scoreToTier } from './scoring/tiers.js'

import type { DecisionResponse, DecisionTier } from '@freemium-guard/shared'
// DecisionResponse helpers
import { TIER_THRESHOLDS } from '@freemium-guard/shared'

/** Returns true when the decision tier allows full benefit. */
export function isAllowed(response: DecisionResponse): boolean {
  return response.tier === 'allow'
}

/** Returns true when the decision tier allows a reduced benefit. */
export function isReduced(response: DecisionResponse): boolean {
  return response.tier === 'allow_reduced'
}

/** Returns true when the decision requires a step-up challenge. */
export function isStepUp(response: DecisionResponse): boolean {
  return response.tier === 'step_up'
}

/** Returns true when the decision is on hold pending review. */
export function isHeld(response: DecisionResponse): boolean {
  return response.tier === 'hold'
}

/** Returns true when the decision denies the request. */
export function isDenied(response: DecisionResponse): boolean {
  return response.tier === 'deny'
}

/** Returns true when evaluation failed and failureMode='open'. */
export function isErrored(response: DecisionResponse): boolean {
  return response.error !== null
}

/** Returns the minimum score for a given tier. */
export function tierMinScore(tier: DecisionTier): number {
  switch (tier) {
    case 'deny':
      return TIER_THRESHOLDS.DENY_MIN
    case 'hold':
      return TIER_THRESHOLDS.HOLD_MIN
    case 'step_up':
      return TIER_THRESHOLDS.STEP_UP_MIN
    case 'allow_reduced':
      return TIER_THRESHOLDS.ALLOW_REDUCED_MIN
    case 'allow':
      return 0
  }
}
