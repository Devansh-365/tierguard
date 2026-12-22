/**
 * StripeSignalSource: extracts card signals from Stripe PaymentMethod / SetupIntent.
 *
 * Signals produced:
 *   card_fingerprint  (hard, identity, 0.95) - Stripe's stable card identifier
 *   bin_last4_expiry  (soft, payment, 0.80)  - last4 + exp_month + exp_year combined
 *   billing_name_postal (soft, payment, 0.45) - billing name + postal code combined
 *
 * Raw card data and billing name are NEVER logged or stored. Only HMAC hashes
 * (computed by the core) reach the database.
 *
 * Usage:
 *   const source = new StripeSignalSource({ stripe, hasher })
 *   // Pass paymentMethodId or setupIntentId in ctx.extra
 *   const signals = await source.collectSignals(ctx)
 */
import type { RawSignalInput, SignalSourceContext, SignalSourcePort } from '@freemium-guard/shared'
import type Stripe from 'stripe'

export interface StripeSignalSourceOptions {
  /**
   * A configured Stripe client instance (the user passes theirs in).
   * The adapter never creates or stores API keys.
   */
  stripe: Stripe
}

/**
 * Collects card-based signals from Stripe for a given signup context.
 *
 * The caller must supply one of the following in ctx.extra:
 *   - paymentMethodId: string  (fetch the PaymentMethod directly)
 *   - setupIntentId: string    (expand payment_method from the SetupIntent)
 */
export class StripeSignalSource implements SignalSourcePort {
  readonly name = 'stripe'

  constructor(private readonly opts: StripeSignalSourceOptions) {}

  async collectSignals(ctx: SignalSourceContext): Promise<RawSignalInput[]> {
    const extra = ctx.extra ?? {}
    const paymentMethodId = extra['paymentMethodId']
    const setupIntentId = extra['setupIntentId']

    let pm: Stripe.PaymentMethod | null = null

    try {
      if (typeof setupIntentId === 'string') {
        const si = await this.opts.stripe.setupIntents.retrieve(setupIntentId, {
          expand: ['payment_method'],
        })
        // payment_method can be a string (unexpanded) or a PaymentMethod object
        const pmField = si.payment_method
        if (pmField && typeof pmField === 'object') {
          pm = pmField as Stripe.PaymentMethod
        } else if (typeof pmField === 'string') {
          pm = await this.opts.stripe.paymentMethods.retrieve(pmField)
        }
      } else if (typeof paymentMethodId === 'string') {
        pm = await this.opts.stripe.paymentMethods.retrieve(paymentMethodId)
      }
    } catch {
      // SignalSourcePort must not throw; return empty on any error
      return []
    }

    if (!pm?.card) return []

    const signals: RawSignalInput[] = []
    const card = pm.card
    const billing = pm.billing_details

    // Hard identity signal: Stripe's stable card fingerprint
    // card.fingerprint uniquely identifies a card number across customers
    if (card.fingerprint) {
      signals.push({
        signalType: 'card_fingerprint',
        rawValue: card.fingerprint,
        valueMeta: { brand: card.brand ?? null },
        confidence: 0.95,
        linkTier: 'hard',
        source: 'stripe_radar',
        linkable: true,
      })
    }

    // Soft payment signal: last4 + expiry
    // Note: Stripe exposes card.last4, card.exp_month, card.exp_year
    // BIN (first 6 digits) is not universally available without special Stripe features;
    // we combine last4 + expiry as a stable soft identifier instead.
    if (card.last4 && card.exp_month && card.exp_year) {
      const paymentKey = `${card.last4}:${card.exp_month}:${card.exp_year}`
      signals.push({
        signalType: 'bin_last4_expiry',
        rawValue: paymentKey,
        valueMeta: {
          last4: card.last4,
          exp_month: card.exp_month,
          exp_year: card.exp_year,
          brand: card.brand ?? null,
        },
        confidence: 0.8,
        linkTier: 'soft',
        source: 'stripe_radar',
        linkable: true,
      })
    }

    // Soft payment signal: billing name + postal code
    // Both are PII; rawValue is passed to the core for HMAC hashing before storage.
    // valueMeta stores only non-sensitive presence flags.
    const postalCode = billing?.address?.postal_code ?? null
    const billingName = billing?.name ?? null
    if (postalCode || billingName) {
      const billingKey = `${(billingName ?? '').toLowerCase().trim()}:${(postalCode ?? '').trim()}`
      signals.push({
        signalType: 'billing_name_postal',
        rawValue: billingKey,
        valueMeta: {
          has_postal: !!postalCode,
          has_name: !!billingName,
        },
        confidence: 0.45,
        linkTier: 'soft',
        source: 'stripe_radar',
        linkable: true,
      })
    }

    return signals
  }
}
