/**
 * @freemium-guard/adapter-stripe
 *
 * Stripe card signals for freemium-guard.
 *
 * Exports:
 *   StripeSignalSource             - card.fingerprint + BIN/last4/expiry + billing postal
 *   StripeWebhookHelper            - setup_intent.succeeded webhook handler
 *   RadarAccountEvaluationsSource  - @experimental Radar multi-account signal
 *   RadarEvaluationsProvider       - interface to implement against Radar API
 */

export type { RadarEvaluationResult, RadarEvaluationsProvider } from './radar-signal-source.js'
export { RadarAccountEvaluationsSource } from './radar-signal-source.js'
export type { StripeSignalSourceOptions } from './stripe-signal-source.js'
export { StripeSignalSource } from './stripe-signal-source.js'
export type {
  StripeWebhookHelperOptions,
  VerifyAndRecordOptions,
  VerifyAndRecordResult,
} from './stripe-webhook-helper.js'
export { StripeWebhookHelper } from './stripe-webhook-helper.js'
