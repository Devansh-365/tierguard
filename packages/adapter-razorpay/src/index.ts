/**
 * @freemium-guard/adapter-razorpay
 *
 * Razorpay card signals and Rs 1 card check for freemium-guard.
 *
 * Exports:
 *   RazorpayClient           - thin fetch wrapper for Razorpay REST API
 *   RazorpayCardSignalSource - card_fingerprint SignalSource via payment card_id
 *   RazorpayCardCheckFlow    - Rs 1 card authorization + step_up grant release
 */

export type {
  CreateOrderResult,
  RazorpayCardCheckOptions,
  VerifyAndReleaseParams,
  VerifyAndReleaseResult,
} from './card-check.js'
export { RazorpayCardCheckFlow } from './card-check.js'
export type { RazorpayCardSignalSourceOptions } from './card-signal-source.js'
export { RazorpayCardSignalSource } from './card-signal-source.js'

export type {
  RazorpayCard,
  RazorpayClientOptions,
  RazorpayOrder,
  RazorpayPayment,
  RazorpayRefund,
} from './razorpay-client.js'
export { RazorpayClient } from './razorpay-client.js'
