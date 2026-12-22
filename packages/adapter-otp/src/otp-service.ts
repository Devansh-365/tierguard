/**
 * OtpVerificationService: ties OTP verification to phone signal storage
 * and step_up grant release.
 *
 * On successful OTP verify:
 *   1. Normalizes the phone to E.164 (default country code +91)
 *   2. HMAC-hashes the phone number via HashingPort
 *   3. Calls guard.recordVerifiedSignals() with the phone hard signal — this
 *      upserts the signal, runs cluster merge, and applies the farm-detection
 *      rule (freezing non-oldest members' credits when a farm is confirmed)
 *   4. Calls completeVerification() to release the step_up grant
 *
 * Raw phone numbers are NEVER logged or stored. The core stores only the
 * HMAC hash. The guard handles signal storage and cluster logic.
 */

import { completeVerification } from '@freemium-guard/credit-policy'
import type {
  DatabasePort,
  HashingPort,
  OtpProvider,
  VerifiedSignalInput,
} from '@freemium-guard/shared'
import { normalizePhone } from '@freemium-guard/shared'
import type { OtpRateLimiter } from './rate-limiter.js'
import { InMemoryOtpRateLimiter } from './rate-limiter.js'

/** Minimal interface this service needs from the FreemiumGuard facade. */
interface SignalRecorderPort {
  recordVerifiedSignals(params: {
    appId: string
    accountId: string
    signals: VerifiedSignalInput[]
  }): Promise<unknown>
}

export interface OtpVerificationServiceOptions {
  provider: OtpProvider
  /**
   * FreemiumGuard facade (or any compatible object). Used to record the
   * verified phone signal and trigger farm-detection after OTP success.
   * Pass the value returned by createFreemiumGuard().
   */
  guard: SignalRecorderPort
  /** DatabasePort -- still required for completeVerification (grant release). */
  db: DatabasePort
  hasher: HashingPort
  appId: string
  /**
   * Default country code for phone normalization (without '+').
   * Default: '91' (India)
   */
  defaultCountryCode?: string
  /**
   * Custom rate limiter. Defaults to in-memory sliding window (3 sends/hour).
   */
  rateLimiter?: OtpRateLimiter
}

export interface SendOtpResult {
  success: boolean
  verificationId: string
  /** E.164-normalized phone that was used for sending */
  normalizedPhone: string | null
  error?: string
}

export interface VerifyAndReleaseParams {
  rawPhone: string
  code: string
  verificationId: string
  grantId: string
  accountId: string
}

export interface VerifyAndReleaseResult {
  verified: boolean
  released: boolean
  normalizedPhone: string | null
  error?: string
}

/**
 * High-level OTP verification flow: send + verify + store signal + release grant.
 */
export class OtpVerificationService {
  private readonly defaultCountryCode: string
  private readonly rateLimiter: OtpRateLimiter

  constructor(private readonly opts: OtpVerificationServiceOptions) {
    this.defaultCountryCode = opts.defaultCountryCode ?? '91'
    this.rateLimiter = opts.rateLimiter ?? new InMemoryOtpRateLimiter()
  }

  /**
   * Normalize the phone, rate-limit by phone hash, then send OTP.
   */
  async sendOtp(rawPhone: string): Promise<SendOtpResult> {
    const normalizedPhone = normalizePhone(rawPhone, this.defaultCountryCode)

    if (!normalizedPhone) {
      return { success: false, verificationId: '', normalizedPhone: null, error: 'INVALID_PHONE' }
    }

    // Rate limit by phone hash to avoid storing raw phone numbers in memory
    const phoneHash = this.opts.hasher.hash(normalizedPhone, this.opts.hasher.activeKeyVersion)

    if (!this.rateLimiter.checkAndRecord(phoneHash)) {
      return {
        success: false,
        verificationId: '',
        normalizedPhone,
        error: 'OTP_RATE_LIMIT_EXCEEDED',
      }
    }

    const result = await this.opts.provider.sendOtp(normalizedPhone)
    return { ...result, normalizedPhone }
  }

  /**
   * Verify the OTP code, then - on success - store the phone hard signal via
   * the guard facade and release the step_up grant.
   */
  async verifyAndRelease(params: VerifyAndReleaseParams): Promise<VerifyAndReleaseResult> {
    const { rawPhone, code, verificationId, grantId, accountId } = params

    const normalizedPhone = normalizePhone(rawPhone, this.defaultCountryCode)
    if (!normalizedPhone) {
      return { verified: false, released: false, normalizedPhone: null, error: 'INVALID_PHONE' }
    }

    // Step 1: Verify OTP with the provider
    const verifyResult = await this.opts.provider.verifyOtp(verificationId, code)
    if (!verifyResult.success) {
      return {
        verified: false,
        released: false,
        normalizedPhone,
        error: verifyResult.error ?? 'OTP_VERIFICATION_FAILED',
      }
    }

    // Step 2: Record phone hard signal via the guard (hashed), merge clusters, enforce farm rule
    try {
      const phoneHash = this.opts.hasher.hash(normalizedPhone, this.opts.hasher.activeKeyVersion)

      await this.opts.guard.recordVerifiedSignals({
        appId: this.opts.appId,
        accountId,
        signals: [
          {
            signalType: 'phone',
            valueHash: phoneHash,
            confidence: 0.85,
            hmacKeyVersion: this.opts.hasher.activeKeyVersion,
            linkable: true,
          },
        ],
      })

      const releaseResult = await completeVerification({ db: this.opts.db, grantId })

      return {
        verified: true,
        released: releaseResult.released,
        normalizedPhone,
      }
    } catch (err) {
      return {
        verified: true,
        released: false,
        normalizedPhone,
        error: `SIGNAL_OR_GRANT_FAILED: ${err instanceof Error ? err.message : String(err)}`,
      }
    }
  }
}
