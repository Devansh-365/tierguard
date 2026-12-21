/**
 * @freemium-guard/credit-policy
 *
 * Grant rules, guard(), recordSpend(), and the freeze/clawback lifecycle.
 * All operations use DatabasePort from @freemium-guard/shared for storage.
 *
 * Quick start:
 *   import { createCreditPolicy, guard, recordSpend } from '@freemium-guard/credit-policy'
 *
 *   const engine = createCreditPolicy(config.creditPolicy)
 *   const plan = engine.planGrant({ appId, accountId, tier, ... })
 *
 *   const result = await guard({ db, appId, accountId, benefitType: 'credits', cost: 10 })
 *   if (result.allowed) { ... }
 *
 *   await recordSpend({ db, appId, accountId, benefitType: 'credits', amount: 10 })
 */

export { createCreditPolicy } from './create-policy.js'
export { buildDefaultRules, DEFAULT_TIER_RULES } from './default-rules.js'
export type { GuardParams } from './guard.js'
export { guard } from './guard.js'
export type {
  CompleteVerificationParams,
  CompleteVerificationResult,
  FileAppealParams,
  FileAppealResult,
  FreezeClusterGrantsParams,
  FreezeClusterGrantsResult,
  ReleaseDueGrantsParams,
  ReleaseDueGrantsResult,
  ResolveAppealParams,
  ResolveAppealResult,
  RunClawbacksParams,
  RunClawbacksResult,
} from './lifecycle.js'
export {
  completeVerification,
  fileAppeal,
  freezeClusterGrants,
  releaseDueGrants,
  resolveAppeal,
  runClawbacks,
} from './lifecycle.js'
export type {
  RecordSpendFailure,
  RecordSpendParams,
  RecordSpendResult,
  RecordSpendSuccess,
} from './record-spend.js'
export { recordSpend } from './record-spend.js'
export { TierGrantRuleSchema, TierGrantRulesSchema } from './schema.js'
