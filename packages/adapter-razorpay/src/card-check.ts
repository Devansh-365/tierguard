/**
 * RazorpayCardCheckFlow: Rs 1 card authorization check for step_up verification.
 *
 * Flow:
 *   1. createOrder()   - Create a Rs 1 (100 paise) order. Return orderId to caller.
 *   2. verifyAndRelease() - Caller provides paymentId + signature after user completes payment.
 *      a. Verify HMAC signature: SHA256(orderId + "|" + paymentId, keySecret)
 *      b. Fetch payment to get card_id (hard identity signal)
 *      c. Call guard.recordVerifiedSignals() with the card_fingerprint -- this upserts
 *         the signal, runs cluster merge, and applies farm-detection (freezing
 *         non-oldest members' credits when a farm is confirmed)
 *      d. Call completeVerification() to release the step_up grant
 *      e. Trigger refund for the Rs 1 payment
 *
 * Signature verification per Razorpay docs:
 * @see https://razorpay.com/docs/payments/payment-gateway/web-integration/standard/build-integration/#14-verify-payment-signature
 *
 * Raw card_id is NEVER logged or stored; it is HMAC-hashed by the core via
 * the signal upsert path.
 */
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import { completeVerification } from '@freemium-guard/credit-policy'
import type { DatabasePort, HashingPort, VerifiedSignalInput } from '@freemium-guard/shared'
import type { RazorpayClient } from './razorpay-client.js'

/** Minimal interface this flow needs from the FreemiumGuard facade. */
interface SignalRecorderPort {
  recordVerifiedSignals(params: {
    appId: string
    accountId: string
    signals: VerifiedSignalInput[]
  }): Promise<unknown>
}

export interface RazorpayCardCheckOptions {
  client: RazorpayClient
  /** Razorpay key_secret - used only for HMAC signature verification, never logged. */
  keySecret: string
  /**
   * FreemiumGuard facade (or any compatible object). Used to record the
   * verified card signal and trigger farm-detection after a successful card check.
   * Pass the value returned by createFreemiumGuard().
   */
  guard: SignalRecorderPort
  /** DatabasePort -- still required for completeVerification (grant release). */
  db: DatabasePort
  hasher: HashingPort
  appId: string
}

export interface CreateOrderResult {
  orderId: string
  amount: number
  currency: string
}

export interface VerifyAndReleaseParams {
  orderId: string
  paymentId: string
  signature: string
  grantId: string
  accountId: string
}

export interface VerifyAndReleaseResult {
  verified: boolean
  released: boolean
  refunded: boolean
  error?: string
}

/**
 * Orchestrates the Rs 1 card check for step_up verification.
 */
export class RazorpayCardCheckFlow {
  constructor(private readonly opts: RazorpayCardCheckOptions) {}

  /**
   * Create a Rs 1 order. The caller presents this orderId to the Razorpay
   * checkout widget; after the user completes payment, Razorpay calls your
   * callback with paymentId and signature.
   */
  async createOrder(): Promise<CreateOrderResult> {
    const receipt = `fg_card_check_${randomUUID().slice(0, 8)}`
    const order = await this.opts.client.createOrder({
      amount: 100, // Rs 1 = 100 paise
      currency: 'INR',
      receipt,
    })
    return {
      orderId: order.id,
      amount: order.amount,
      currency: order.currency,
    }
  }

  /**
   * Verify the Razorpay payment signature, store the card signal via the guard
   * facade, release the step_up grant, and trigger a refund of the Rs 1 charge.
   *
   * Returns verified=false if the signature is invalid or the payment has no
   * associated card.
   */
  async verifyAndRelease(params: VerifyAndReleaseParams): Promise<VerifyAndReleaseResult> {
    const { orderId, paymentId, signature, grantId, accountId } = params

    // Step 1: Verify HMAC-SHA256 signature
    // Per Razorpay docs: HMAC_SHA256(orderId + "|" + paymentId, keySecret)
    const expectedSignature = createHmac('sha256', this.opts.keySecret)
      .update(`${orderId}|${paymentId}`)
      .digest('hex')

    // Timing-safe comparison: convert hex strings to Buffers of equal length.
    const expectedBuf = Buffer.from(expectedSignature, 'hex')
    const submittedBuf = Buffer.from(
      signature.length === expectedSignature.length
        ? signature
        : '0'.repeat(expectedSignature.length),
      'hex',
    )
    const signaturesMatch =
      timingSafeEqual(expectedBuf, submittedBuf) && signature.length === expectedSignature.length
    if (!signaturesMatch) {
      return { verified: false, released: false, refunded: false, error: 'SIGNATURE_MISMATCH' }
    }

    // Step 2: Fetch payment to get card_id
    let cardId: string | null = null
    try {
      const payment = await this.opts.client.fetchPayment(paymentId)
      cardId = payment.card_id ?? null
    } catch (err) {
      return {
        verified: true,
        released: false,
        refunded: false,
        error: `PAYMENT_FETCH_FAILED: ${err instanceof Error ? err.message : String(err)}`,
      }
    }

    if (!cardId) {
      return { verified: true, released: false, refunded: false, error: 'NO_CARD_ID' }
    }

    // Step 3: Record card_fingerprint signal via the guard (hashed), merge clusters, enforce farm rule
    let released = false
    try {
      const hash = this.opts.hasher.hash(cardId, this.opts.hasher.activeKeyVersion)

      await this.opts.guard.recordVerifiedSignals({
        appId: this.opts.appId,
        accountId,
        signals: [
          {
            signalType: 'card_fingerprint',
            valueHash: hash,
            confidence: 0.95,
            hmacKeyVersion: this.opts.hasher.activeKeyVersion,
            linkable: true,
          },
        ],
      })

      const result = await completeVerification({ db: this.opts.db, grantId })
      released = result.released
    } catch (err) {
      return {
        verified: true,
        released: false,
        refunded: false,
        error: `GRANT_RELEASE_FAILED: ${err instanceof Error ? err.message : String(err)}`,
      }
    }

    // Step 4: Refund the Rs 1 payment (best-effort; do not fail verification on refund error)
    let refunded = false
    try {
      await this.opts.client.refundPayment(paymentId, 100)
      refunded = true
    } catch {
      // Refund failure is not critical; the grant is already released
    }

    return { verified: true, released, refunded }
  }
}
