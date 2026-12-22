/**
 * @experimental
 *
 * RadarAccountEvaluationsSource: Stripe Radar multi-account signal.
 *
 * EXPERIMENTAL NOTICE: The Stripe Radar Account Evaluations API shape could
 * not be confirmed from public Stripe documentation at the time of
 * implementation. This source is intentionally placed behind a small provider
 * interface so callers can plug in the actual endpoint once confirmed for their
 * Stripe account tier.
 *
 * Do NOT rely on specific field names from this implementation in production
 * until you have validated them against your Stripe Radar configuration.
 *
 * Signal produced:
 *   radar_multi_account (soft, non-linkable, 0.85) - Stripe flagged this PM
 *   as associated with multiple accounts in their system.
 *
 * Usage:
 *   const provider: RadarEvaluationsProvider = {
 *     async evaluate(paymentMethodId) {
 *       // Call your confirmed Radar endpoint here
 *       return { multiAccountFlag: true, riskLevel: 'high' }
 *     }
 *   }
 *   const source = new RadarAccountEvaluationsSource(provider)
 */
import type { RawSignalInput, SignalSourceContext, SignalSourcePort } from '@freemium-guard/shared'

/**
 * Result of a Radar evaluation.
 * Extend this interface when the actual API shape is confirmed.
 */
export interface RadarEvaluationResult {
  /** True when Stripe Radar flagged this entity as associated with multiple accounts. */
  multiAccountFlag: boolean
  /** Risk level string from Stripe if available (e.g. 'normal', 'elevated', 'highest'). */
  riskLevel?: string | null
}

/**
 * Pluggable provider for Stripe Radar Account Evaluations.
 *
 * Implement this against the actual Stripe Radar API endpoint available in
 * your Stripe account. The endpoint and response shape depend on your Stripe
 * plan and Radar for Fraud Teams configuration.
 */
export interface RadarEvaluationsProvider {
  /**
   * Retrieve the Radar evaluation for a PaymentMethod or customer.
   *
   * Returns null if no evaluation is available or the entity is unknown.
   * Must not throw; return null on error.
   */
  evaluate(paymentMethodId: string): Promise<RadarEvaluationResult | null>
}

/**
 * @experimental
 * SignalSource that emits a non-linkable radar_multi_account signal when
 * Stripe Radar flags the PaymentMethod.
 *
 * The signal is non-linkable (linkable: false) because Radar verdicts are
 * account-level opinions from an external system, not direct identity links.
 * They contribute direct evidence points but do NOT trigger cluster merges.
 *
 * Requires paymentMethodId in ctx.extra.
 */
export class RadarAccountEvaluationsSource implements SignalSourcePort {
  readonly name = 'stripe_radar_evaluations'

  constructor(private readonly provider: RadarEvaluationsProvider) {}

  async collectSignals(ctx: SignalSourceContext): Promise<RawSignalInput[]> {
    const paymentMethodId = ctx.extra?.['paymentMethodId']
    if (typeof paymentMethodId !== 'string') return []

    try {
      const result = await this.provider.evaluate(paymentMethodId)
      if (!result?.multiAccountFlag) return []

      return [
        {
          signalType: 'radar_multi_account',
          // The raw value is the accountId (not PII); hashing is harmless here but
          // it means two accounts flagged independently do NOT auto-link in the graph
          // (linkable: false enforces this regardless of hash collisions).
          rawValue: ctx.accountId,
          valueMeta: {
            risk_level: result.riskLevel ?? null,
          },
          confidence: 0.85,
          linkTier: 'soft',
          source: 'stripe_radar',
          linkable: false,
        },
      ]
    } catch {
      return []
    }
  }
}
