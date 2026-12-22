/**
 * RazorpayCardSignalSource: extracts card identity signals from Razorpay payments.
 *
 * Signal produced:
 *   card_fingerprint (hard, identity, 0.95) - Razorpay card_id as stable identifier
 *
 * Note on Razorpay card fingerprints:
 *   Unlike Stripe, Razorpay does not expose a cryptographic card fingerprint field
 *   in its public REST API. The card_id returned by Razorpay serves as a stable
 *   per-card-per-account identifier (similar to a Payment Account Reference / PAR).
 *   It is used here as the card_fingerprint raw value and HMAC-hashed by the core
 *   before database storage.
 *
 * Usage:
 *   const source = new RazorpayCardSignalSource({ client })
 *   // Pass paymentId in ctx.extra
 *   const signals = await source.collectSignals(ctx)
 */
import type { RawSignalInput, SignalSourceContext, SignalSourcePort } from '@freemium-guard/shared'
import type { RazorpayClient } from './razorpay-client.js'

export interface RazorpayCardSignalSourceOptions {
  client: RazorpayClient
}

/**
 * Fetches the card_id for a completed Razorpay card payment and emits it as
 * a hard card_fingerprint signal.
 *
 * Requires paymentId in ctx.extra.
 */
export class RazorpayCardSignalSource implements SignalSourcePort {
  readonly name = 'razorpay'

  constructor(private readonly opts: RazorpayCardSignalSourceOptions) {}

  async collectSignals(ctx: SignalSourceContext): Promise<RawSignalInput[]> {
    const paymentId = ctx.extra?.['paymentId']
    if (typeof paymentId !== 'string') return []

    try {
      const payment = await this.opts.client.fetchPayment(paymentId)

      if (!payment.card_id) return []

      return [
        {
          signalType: 'card_fingerprint',
          rawValue: payment.card_id,
          valueMeta: {
            razorpay_payment_id: paymentId,
          },
          confidence: 0.95,
          linkTier: 'hard',
          source: 'builtin',
          linkable: true,
        },
      ]
    } catch {
      // SignalSourcePort must not throw
      return []
    }
  }
}
