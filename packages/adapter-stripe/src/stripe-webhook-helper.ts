/**
 * StripeWebhookHelper: verifies Stripe webhook signatures and extracts
 * the PaymentMethod ID from setup_intent.succeeded events.
 *
 * Usage:
 *   const helper = new StripeWebhookHelper({ stripe, webhookSecret })
 *
 *   // In your webhook route:
 *   const event = helper.constructEvent(rawBody, req.headers['stripe-signature'])
 *   const pmId = helper.extractPaymentMethodId(event)
 *   if (pmId) {
 *     const signals = await stripeSource.collectSignals({ ..., extra: { paymentMethodId: pmId } })
 *   }
 *
 *   // Or, to trigger late-farm detection automatically:
 *   await helper.verifyAndRecord(event, { accountId, guard })
 */
import type { VerifiedSignalInput } from '@freemium-guard/shared'
import type Stripe from 'stripe'

export interface StripeWebhookHelperOptions {
  /** A configured Stripe client instance. */
  stripe: Stripe
  /**
   * The webhook endpoint secret from your Stripe dashboard.
   * Starts with 'whsec_'.
   */
  webhookSecret: string
}

/** Minimal interface needed from the FreemiumGuard facade. */
interface SignalRecorderPort {
  recordVerifiedSignals(params: {
    appId: string
    accountId: string
    signals: VerifiedSignalInput[]
  }): Promise<unknown>
}

export interface VerifyAndRecordOptions {
  /** The freemium-guard account ID for the user who added the card. */
  accountId: string
  /** appId used by the FreemiumGuard instance. */
  appId: string
  /**
   * FreemiumGuard facade (or any compatible object). Used to record the
   * verified card fingerprint signal and trigger farm detection.
   * Pass the value returned by createFreemiumGuard().
   */
  guard: SignalRecorderPort
  /** HMAC key version from the hasher used by the guard instance. */
  hmacKeyVersion: number
  /** Hash the card fingerprint with this function (should be guard's hasher.hash). */
  hashFn: (value: string, keyVersion: number) => string
}

export interface VerifyAndRecordResult {
  /** True if the event was a setup_intent.succeeded with a card fingerprint. */
  processed: boolean
  /** The card fingerprint that was recorded, or null if none. */
  cardFingerprint: string | null
}

export class StripeWebhookHelper {
  constructor(private readonly opts: StripeWebhookHelperOptions) {}

  /**
   * Verify the Stripe webhook signature and return the parsed event.
   *
   * Throws Stripe.errors.StripeSignatureVerificationError if the signature
   * is invalid or the payload is malformed.
   *
   * @param payload - Raw request body (Buffer or string). Must NOT be parsed.
   * @param signature - Value of the 'stripe-signature' header.
   */
  constructEvent(payload: string | Buffer, signature: string): Stripe.Event {
    return this.opts.stripe.webhooks.constructEvent(payload, signature, this.opts.webhookSecret)
  }

  /**
   * Extract the PaymentMethod ID from a setup_intent.succeeded event.
   *
   * Returns null if:
   *   - The event type is not 'setup_intent.succeeded'
   *   - The SetupIntent has no attached PaymentMethod
   */
  extractPaymentMethodId(event: Stripe.Event): string | null {
    if (event.type !== 'setup_intent.succeeded') return null

    const si = event.data.object as Stripe.SetupIntent
    const pm = si.payment_method

    if (typeof pm === 'string') return pm
    if (pm && typeof pm === 'object' && 'id' in pm) {
      return (pm as Stripe.PaymentMethod).id
    }
    return null
  }

  /**
   * Process a setup_intent.succeeded webhook event: fetch the card fingerprint
   * from Stripe and record it as a verified hard signal via the guard facade.
   *
   * This triggers the late-farm-detection rule: when two accounts share the
   * same card fingerprint, they are merged into a cluster and the non-oldest
   * member's unused credits are frozen automatically.
   *
   * Returns processed=false for event types other than setup_intent.succeeded
   * or when no card fingerprint is available.
   *
   * Raw card fingerprints are NEVER stored; only the HMAC hash reaches the db.
   */
  async verifyAndRecord(
    event: Stripe.Event,
    options: VerifyAndRecordOptions,
  ): Promise<VerifyAndRecordResult> {
    const pmId = this.extractPaymentMethodId(event)
    if (!pmId) {
      return { processed: false, cardFingerprint: null }
    }

    let fingerprint: string | null = null
    try {
      const pm = await this.opts.stripe.paymentMethods.retrieve(pmId)
      fingerprint = pm.card?.fingerprint ?? null
    } catch {
      return { processed: false, cardFingerprint: null }
    }

    if (!fingerprint) {
      return { processed: false, cardFingerprint: null }
    }

    const valueHash = options.hashFn(fingerprint, options.hmacKeyVersion)
    await options.guard.recordVerifiedSignals({
      appId: options.appId,
      accountId: options.accountId,
      signals: [
        {
          signalType: 'card_fingerprint',
          valueHash,
          confidence: 0.95,
          hmacKeyVersion: options.hmacKeyVersion,
          linkable: true,
        },
      ],
    })

    return { processed: true, cardFingerprint: fingerprint }
  }
}
