/**
 * In-memory rate limiter for OTP sends, keyed by phone hash.
 *
 * Purpose: prevent OTP send abuse by limiting how many OTPs can be sent to
 * one phone number within a rolling time window. The key is the HMAC hash of
 * the phone number (never the raw number).
 *
 * This is an in-process, single-instance rate limiter suitable for single
 * server deployments. For multi-instance deployments (k8s, serverless), use a
 * distributed store (Redis, Upstash) and implement OtpRateLimiter against it.
 */

export interface OtpRateLimiter {
  /**
   * Returns true if the send is allowed; false if it should be blocked.
   * When allowed, the limiter records the send attempt.
   */
  checkAndRecord(phoneHash: string): boolean
}

interface BucketEntry {
  timestamps: number[]
}

export interface InMemoryRateLimiterOptions {
  /**
   * Maximum number of OTP sends allowed per phoneHash within windowMs.
   * Default: 3
   */
  maxSends?: number
  /**
   * Rolling time window in milliseconds.
   * Default: 3_600_000 (1 hour)
   */
  windowMs?: number
}

/**
 * In-memory sliding-window rate limiter.
 *
 * Not suitable for distributed deployments. Implement OtpRateLimiter
 * interface for Redis/Upstash in those environments.
 */
export class InMemoryOtpRateLimiter implements OtpRateLimiter {
  private readonly buckets = new Map<string, BucketEntry>()
  private readonly maxSends: number
  private readonly windowMs: number

  constructor(opts: InMemoryRateLimiterOptions = {}) {
    this.maxSends = opts.maxSends ?? 3
    this.windowMs = opts.windowMs ?? 3_600_000
  }

  checkAndRecord(phoneHash: string): boolean {
    const now = Date.now()
    const cutoff = now - this.windowMs

    let bucket = this.buckets.get(phoneHash)
    if (!bucket) {
      bucket = { timestamps: [] }
      this.buckets.set(phoneHash, bucket)
    }

    // Evict timestamps outside the window
    bucket.timestamps = bucket.timestamps.filter((ts) => ts > cutoff)

    if (bucket.timestamps.length >= this.maxSends) {
      return false
    }

    bucket.timestamps.push(now)
    return true
  }

  /** Reset all buckets (for testing). */
  reset(): void {
    this.buckets.clear()
  }
}
