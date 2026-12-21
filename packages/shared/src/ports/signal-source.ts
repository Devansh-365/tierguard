import type { RawSignalInput } from '../types/signal.js'

/**
 * Context passed to a SignalSource when requesting signals for an account.
 * Contains raw (unhashed) data the host app has collected at signup time.
 */
export interface SignalSourceContext {
  appId: string
  accountId: string
  /** Raw IP address (v4 or v6). The core normalizes and hashes it. */
  ipAddress?: string | null
  /** Raw email address. The core normalizes and hashes it. */
  email?: string | null
  /** Raw phone number. The core normalizes to E.164 and hashes it. */
  phone?: string | null
  /** User agent string. */
  userAgent?: string | null
  /** Browser SDK payload (fingerprint, device cookie, challenge token). */
  browserPayload?: Record<string, unknown> | null
  /** Additional arbitrary context the adapter may use. */
  extra?: Record<string, unknown> | null
}

/**
 * A pluggable signal source (section 3.14).
 * Implement this interface to provide signals from external services
 * (Stripe Radar, Stytch DFP, etc.) or custom sources.
 *
 * Signals from any source are normalized to RawSignalInput before scoring.
 */
export interface SignalSourcePort {
  /** Display name for logging and debug output. */
  readonly name: string

  /**
   * Collect signals for an account signup or evaluation.
   * Returns an empty array if no signals are available.
   * Must not throw; return [] on error and log internally.
   */
  collectSignals(ctx: SignalSourceContext): Promise<RawSignalInput[]>
}
