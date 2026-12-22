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
 */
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
}
