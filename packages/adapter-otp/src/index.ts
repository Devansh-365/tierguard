/**
 * @freemium-guard/adapter-otp
 *
 * Phone OTP verification for freemium-guard step_up grants.
 *
 * Exports:
 *   TwilioVerifyProvider      - Twilio Verify v2 REST (fetch, no SDK)
 *   MSG91Provider             - MSG91 OTP API v5 REST (fetch, no SDK, India-first)
 *   OtpVerificationService    - Ties OTP verify to phone signal + grant release
 *   InMemoryOtpRateLimiter    - In-memory sliding window rate limiter (default)
 *   OtpRateLimiter            - Interface for custom rate limiter implementations
 */

export type { MSG91ProviderOptions } from './msg91.js'
export { MSG91Provider } from './msg91.js'
export type {
  OtpVerificationServiceOptions,
  SendOtpResult,
  VerifyAndReleaseParams,
  VerifyAndReleaseResult,
} from './otp-service.js'
export { OtpVerificationService } from './otp-service.js'
export type { InMemoryRateLimiterOptions, OtpRateLimiter } from './rate-limiter.js'
export { InMemoryOtpRateLimiter } from './rate-limiter.js'
export type { TwilioVerifyProviderOptions } from './twilio-verify.js'
export { TwilioVerifyProvider } from './twilio-verify.js'
