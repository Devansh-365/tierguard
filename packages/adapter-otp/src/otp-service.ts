/**
 * OtpVerificationService: ties OTP verification to phone signal storage
 * and step_up grant release.
 *
 * On successful OTP verify:
 *   1. Normalizes the phone to E.164 (default country code +91)
 *   2. HMAC-hashes the phone number via HashingPort
 *   3. Upserts a phone hard signal in the database
 *   4. Calls completeVerification() to release the step_up grant
 *
 * Raw phone numbers are NEVER logged or stored. The core stores only the
 * HMAC hash. This service stores the hash directly via DatabasePort.
 */

import { completeVerification } from '@freemium-guard/credit-policy'
import type { DatabasePort, HashingPort, OtpProvider } from '@freemium-guard/shared'
import { normalizePhone, recordVerifiedSignals } from '@freemium-guard/shared'
import type { OtpRateLimiter } from './rate-limiter.js'
import { InMemoryOtpRateLimiter } from './rate-limiter.js'

export interface OtpVerificationServiceOptions {
  provider: OtpProvider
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
  /**
   * Cluster member cap forwarded from FreemiumGuardConfig.scoring.clusterCap.
   * When a verified phone links two clusters above this cap the cluster is
   * flagged and all grants are frozen. Default: 50.
   */
  clusterCap?: number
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
   * Verify the OTP code, then - on success - store the phone hard signal and
   * release the step_up grant.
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

    // Step 2: Store phone hard signal (hashed), merge clusters, enforce cap
    try {
      const phoneHash = this.opts.hasher.hash(normalizedPhone, this.opts.hasher.activeKeyVersion)

      await recordVerifiedSignals({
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
        clusterCap: this.opts.clusterCap ?? 50,
        db: this.opts.db,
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
