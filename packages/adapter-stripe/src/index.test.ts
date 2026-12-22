import { describe, expect, it, vi } from 'vitest'
import type { RadarEvaluationsProvider } from './radar-signal-source.js'
import { RadarAccountEvaluationsSource } from './radar-signal-source.js'
import { StripeSignalSource } from './stripe-signal-source.js'
import { StripeWebhookHelper } from './stripe-webhook-helper.js'

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeStripeClient(overrides: Record<string, unknown> = {}) {
  return {
    paymentMethods: {
      retrieve: vi.fn(),
    },
    setupIntents: {
      retrieve: vi.fn(),
    },
    webhooks: {
      constructEvent: vi.fn(),
    },
    ...overrides,
  }
}

const FAKE_PM = {
  id: 'pm_test123',
  object: 'payment_method',
  type: 'card',
  card: {
    fingerprint: 'fp_abc123def456',
    last4: '4242',
    exp_month: 12,
    exp_year: 2027,
    brand: 'visa',
  },
  billing_details: {
    name: 'Jane Doe',
    address: {
      postal_code: '10001',
    },
  },
}

const BASE_CTX = {
  appId: 'app1',
  accountId: 'acct_1',
  extra: { paymentMethodId: 'pm_test123' },
}

// ---------------------------------------------------------------------------
// StripeSignalSource: hashing (no raw values stored)
// ---------------------------------------------------------------------------

describe('StripeSignalSource', () => {
  it('extracts card_fingerprint, bin_last4_expiry, billing_name_postal signals', async () => {
    const stripe = makeStripeClient()
    ;(stripe.paymentMethods.retrieve as ReturnType<typeof vi.fn>).mockResolvedValue(FAKE_PM)

    const source = new StripeSignalSource({ stripe: stripe as never })
    const signals = await source.collectSignals(BASE_CTX)

    expect(signals).toHaveLength(3)

    const fingerprint = signals.find((s) => s.signalType === 'card_fingerprint')
    expect(fingerprint).toBeDefined()
    expect(fingerprint!.rawValue).toBe('fp_abc123def456')
    expect(fingerprint!.linkTier).toBe('hard')
    expect(fingerprint!.linkable).toBe(true)
    expect(fingerprint!.confidence).toBe(0.95)

    const payment = signals.find((s) => s.signalType === 'bin_last4_expiry')
    expect(payment).toBeDefined()
    expect(payment!.rawValue).toBe('4242:12:2027')
    expect(payment!.linkTier).toBe('soft')
    expect(payment!.confidence).toBe(0.8)

    const billing = signals.find((s) => s.signalType === 'billing_name_postal')
    expect(billing).toBeDefined()
    // rawValue contains billing name + postal - should NOT be logged or stored raw
    expect(billing!.rawValue).toBe('jane doe:10001')
    expect(billing!.linkTier).toBe('soft')
    expect(billing!.confidence).toBe(0.45)
    // valueMeta must NOT contain raw name or postal
    expect(billing!.valueMeta!['has_name']).toBe(true)
    expect(billing!.valueMeta!['has_postal']).toBe(true)
    expect(billing!.valueMeta).not.toHaveProperty('name')
    expect(billing!.valueMeta).not.toHaveProperty('postal_code')
  })

  it('returns empty array when no extra ids provided', async () => {
    const stripe = makeStripeClient()
    const source = new StripeSignalSource({ stripe: stripe as never })
    const signals = await source.collectSignals({ appId: 'app1', accountId: 'acct_1' })
    expect(signals).toEqual([])
  })

  it('returns empty array on Stripe API error', async () => {
    const stripe = makeStripeClient()
    ;(stripe.paymentMethods.retrieve as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error('stripe error'),
    )
    const source = new StripeSignalSource({ stripe: stripe as never })
    const signals = await source.collectSignals(BASE_CTX)
    expect(signals).toEqual([])
  })

  it('expands payment_method from setupIntentId', async () => {
    const stripe = makeStripeClient()
    ;(stripe.setupIntents.retrieve as ReturnType<typeof vi.fn>).mockResolvedValue({
      id: 'seti_test',
      payment_method: FAKE_PM,
    })
    const source = new StripeSignalSource({ stripe: stripe as never })
    const signals = await source.collectSignals({
      appId: 'app1',
      accountId: 'acct_1',
      extra: { setupIntentId: 'seti_test' },
    })
    expect(signals.find((s) => s.signalType === 'card_fingerprint')).toBeDefined()
  })

  it('fetches payment_method by string id from setupIntent', async () => {
    const stripe = makeStripeClient()
    ;(stripe.setupIntents.retrieve as ReturnType<typeof vi.fn>).mockResolvedValue({
      id: 'seti_test',
      payment_method: 'pm_test123',
    })
    ;(stripe.paymentMethods.retrieve as ReturnType<typeof vi.fn>).mockResolvedValue(FAKE_PM)
    const source = new StripeSignalSource({ stripe: stripe as never })
    const signals = await source.collectSignals({
      appId: 'app1',
      accountId: 'acct_1',
      extra: { setupIntentId: 'seti_test' },
    })
    expect(signals.find((s) => s.signalType === 'card_fingerprint')).toBeDefined()
  })

  it('skips billing_name_postal when neither name nor postal available', async () => {
    const stripe = makeStripeClient()
    ;(stripe.paymentMethods.retrieve as ReturnType<typeof vi.fn>).mockResolvedValue({
      ...FAKE_PM,
      billing_details: { name: null, address: null },
    })
    const source = new StripeSignalSource({ stripe: stripe as never })
    const signals = await source.collectSignals(BASE_CTX)
    expect(signals.find((s) => s.signalType === 'billing_name_postal')).toBeUndefined()
  })

  it('verifies rawValue is not stored in valueMeta for card_fingerprint', async () => {
    const stripe = makeStripeClient()
    ;(stripe.paymentMethods.retrieve as ReturnType<typeof vi.fn>).mockResolvedValue(FAKE_PM)
    const source = new StripeSignalSource({ stripe: stripe as never })
    const signals = await source.collectSignals(BASE_CTX)
    const fp = signals.find((s) => s.signalType === 'card_fingerprint')!
    // valueMeta must not contain the fingerprint value
    expect(JSON.stringify(fp.valueMeta ?? {})).not.toContain('fp_abc123def456')
  })
})

// ---------------------------------------------------------------------------
// StripeWebhookHelper: signature verification pass and fail
// ---------------------------------------------------------------------------

describe('StripeWebhookHelper', () => {
  it('calls stripe.webhooks.constructEvent with correct args', () => {
    const stripe = makeStripeClient()
    const mockEvent = {
      type: 'setup_intent.succeeded',
      data: { object: { id: 'seti_1', payment_method: 'pm_1' } },
    }
    ;(stripe.webhooks.constructEvent as ReturnType<typeof vi.fn>).mockReturnValue(mockEvent)

    const helper = new StripeWebhookHelper({
      stripe: stripe as never,
      webhookSecret: 'whsec_test',
    })
    const event = helper.constructEvent('raw_body', 'stripe_sig_header')

    expect(stripe.webhooks.constructEvent).toHaveBeenCalledWith(
      'raw_body',
      'stripe_sig_header',
      'whsec_test',
    )
    expect(event).toBe(mockEvent)
  })

  it('propagates signature verification failure', () => {
    const stripe = makeStripeClient()
    ;(stripe.webhooks.constructEvent as ReturnType<typeof vi.fn>).mockImplementation(() => {
      throw new Error('No signatures found matching the expected signature for payload')
    })

    const helper = new StripeWebhookHelper({
      stripe: stripe as never,
      webhookSecret: 'whsec_test',
    })
    expect(() => helper.constructEvent('tampered', 'bad_sig')).toThrow()
  })

  it('extracts paymentMethodId from setup_intent.succeeded (string PM)', () => {
    const stripe = makeStripeClient()
    const helper = new StripeWebhookHelper({ stripe: stripe as never, webhookSecret: 'whsec_test' })

    const event = {
      type: 'setup_intent.succeeded',
      data: {
        object: { payment_method: 'pm_extracted' },
      },
    } as never

    expect(helper.extractPaymentMethodId(event)).toBe('pm_extracted')
  })

  it('extracts paymentMethodId from setup_intent.succeeded (object PM)', () => {
    const stripe = makeStripeClient()
    const helper = new StripeWebhookHelper({ stripe: stripe as never, webhookSecret: 'whsec_test' })

    const event = {
      type: 'setup_intent.succeeded',
      data: {
        object: { payment_method: { id: 'pm_object' } },
      },
    } as never

    expect(helper.extractPaymentMethodId(event)).toBe('pm_object')
  })

  it('returns null for non-setup_intent events', () => {
    const stripe = makeStripeClient()
    const helper = new StripeWebhookHelper({ stripe: stripe as never, webhookSecret: 'whsec_test' })

    const event = { type: 'payment_intent.succeeded', data: { object: {} } } as never
    expect(helper.extractPaymentMethodId(event)).toBeNull()
  })

  it('returns null when PM is null in event', () => {
    const stripe = makeStripeClient()
    const helper = new StripeWebhookHelper({ stripe: stripe as never, webhookSecret: 'whsec_test' })

    const event = {
      type: 'setup_intent.succeeded',
      data: { object: { payment_method: null } },
    } as never

    expect(helper.extractPaymentMethodId(event)).toBeNull()
  })

  it('verifyAndRecord calls guard with hashed card fingerprint on setup_intent.succeeded', async () => {
    const stripe = makeStripeClient()
    ;(stripe.paymentMethods.retrieve as ReturnType<typeof vi.fn>).mockResolvedValue(FAKE_PM)

    const helper = new StripeWebhookHelper({ stripe: stripe as never, webhookSecret: 'whsec_test' })

    const guard = {
      recordVerifiedSignals: vi.fn().mockResolvedValue({
        merged: true,
        frozen: true,
        clusterId: 'cluster_1',
        frozenGrantIds: ['grant_2'],
        tier: 'review',
        score: 0.9,
        reasons: ['cluster_abuse'],
      }),
    }

    const hashFn = (v: string, _keyVersion: number) => `v1:${Buffer.from(v).toString('hex')}`

    const event = {
      type: 'setup_intent.succeeded',
      data: { object: { payment_method: 'pm_test123' } },
    } as never

    const result = await helper.verifyAndRecord(event, {
      accountId: 'acct_1',
      appId: 'app1',
      guard,
      hmacKeyVersion: 1,
      hashFn,
    })

    expect(result.processed).toBe(true)
    expect(result.cardFingerprint).toBe('fp_abc123def456')
    expect(guard.recordVerifiedSignals).toHaveBeenCalledOnce()

    const callArgs = guard.recordVerifiedSignals.mock.calls[0]![0]
    expect(callArgs.appId).toBe('app1')
    expect(callArgs.accountId).toBe('acct_1')
    expect(callArgs.signals).toHaveLength(1)
    expect(callArgs.signals[0]!.signalType).toBe('card_fingerprint')
    expect(callArgs.signals[0]!.valueHash).not.toBe('fp_abc123def456')
    expect(callArgs.signals[0]!.linkable).toBe(true)
  })

  it('verifyAndRecord returns processed=false for non-setup_intent events', async () => {
    const stripe = makeStripeClient()
    const helper = new StripeWebhookHelper({ stripe: stripe as never, webhookSecret: 'whsec_test' })
    const guard = { recordVerifiedSignals: vi.fn() }

    const event = { type: 'payment_intent.succeeded', data: { object: {} } } as never
    const result = await helper.verifyAndRecord(event, {
      accountId: 'acct_1',
      appId: 'app1',
      guard,
      hmacKeyVersion: 1,
      hashFn: (v) => v,
    })

    expect(result.processed).toBe(false)
    expect(guard.recordVerifiedSignals).not.toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------------------
// RadarAccountEvaluationsSource (experimental)
// ---------------------------------------------------------------------------

describe('RadarAccountEvaluationsSource (experimental)', () => {
  it('emits radar_multi_account signal when flagged', async () => {
    const provider: RadarEvaluationsProvider = {
      evaluate: vi.fn().mockResolvedValue({ multiAccountFlag: true, riskLevel: 'high' }),
    }
    const source = new RadarAccountEvaluationsSource(provider)
    const signals = await source.collectSignals({
      appId: 'app1',
      accountId: 'acct_1',
      extra: { paymentMethodId: 'pm_test' },
    })
    expect(signals).toHaveLength(1)
    expect(signals[0]!.signalType).toBe('radar_multi_account')
    expect(signals[0]!.linkable).toBe(false)
    expect(signals[0]!.linkTier).toBe('soft')
    expect(signals[0]!.confidence).toBe(0.85)
    expect(signals[0]!.valueMeta!['risk_level']).toBe('high')
  })

  it('returns empty when not flagged', async () => {
    const provider: RadarEvaluationsProvider = {
      evaluate: vi.fn().mockResolvedValue({ multiAccountFlag: false }),
    }
    const source = new RadarAccountEvaluationsSource(provider)
    const signals = await source.collectSignals({
      appId: 'app1',
      accountId: 'acct_1',
      extra: { paymentMethodId: 'pm_test' },
    })
    expect(signals).toEqual([])
  })

  it('returns empty when provider returns null', async () => {
    const provider: RadarEvaluationsProvider = {
      evaluate: vi.fn().mockResolvedValue(null),
    }
    const source = new RadarAccountEvaluationsSource(provider)
    const signals = await source.collectSignals({
      appId: 'app1',
      accountId: 'acct_1',
      extra: { paymentMethodId: 'pm_test' },
    })
    expect(signals).toEqual([])
  })

  it('returns empty on provider error', async () => {
    const provider: RadarEvaluationsProvider = {
      evaluate: vi.fn().mockRejectedValue(new Error('radar error')),
    }
    const source = new RadarAccountEvaluationsSource(provider)
    const signals = await source.collectSignals({
      appId: 'app1',
      accountId: 'acct_1',
      extra: { paymentMethodId: 'pm_test' },
    })
    expect(signals).toEqual([])
  })

  it('returns empty when no paymentMethodId in extra', async () => {
    const provider: RadarEvaluationsProvider = {
      evaluate: vi.fn(),
    }
    const source = new RadarAccountEvaluationsSource(provider)
    const signals = await source.collectSignals({ appId: 'app1', accountId: 'acct_1' })
    expect(signals).toEqual([])
    expect(provider.evaluate).not.toHaveBeenCalled()
  })
})
