import { createHmac } from 'node:crypto'
import { createHasher } from '@freemium-guard/shared'
import { createInMemoryDatabase, InMemoryDatabase } from '@freemium-guard/shared/testing'
import { describe, expect, it, vi } from 'vitest'
import { RazorpayCardCheckFlow } from './card-check.js'
import { RazorpayCardSignalSource } from './card-signal-source.js'
import type { RazorpayClient } from './razorpay-client.js'

// ---------------------------------------------------------------------------
// Mock Razorpay client
// ---------------------------------------------------------------------------

function makeClient(
  overrides: Partial<{ [K in keyof RazorpayClient]: unknown }> = {},
): RazorpayClient {
  return {
    createOrder: vi.fn().mockResolvedValue({
      id: 'order_test123',
      entity: 'order',
      amount: 100,
      currency: 'INR',
      status: 'created',
      receipt: 'fg_card_check_abc',
      created_at: Date.now(),
    }),
    fetchPayment: vi.fn().mockResolvedValue({
      id: 'pay_test456',
      entity: 'payment',
      amount: 100,
      currency: 'INR',
      status: 'captured',
      method: 'card',
      card_id: 'card_xyz789',
    }),
    fetchCard: vi.fn().mockResolvedValue({
      id: 'card_xyz789',
      entity: 'card',
      name: null,
      network: 'Visa',
      issuer: null,
      international: false,
      emi: false,
      sub_type: null,
    }),
    refundPayment: vi.fn().mockResolvedValue({
      id: 'rfnd_test',
      entity: 'refund',
      amount: 100,
      currency: 'INR',
      payment_id: 'pay_test456',
      status: 'processed',
    }),
    ...overrides,
  } as unknown as RazorpayClient
}

// ---------------------------------------------------------------------------
// RazorpayCardSignalSource
// ---------------------------------------------------------------------------

describe('RazorpayCardSignalSource', () => {
  it('emits card_fingerprint hard signal using card_id', async () => {
    const client = makeClient()
    const source = new RazorpayCardSignalSource({ client })

    const signals = await source.collectSignals({
      appId: 'app1',
      accountId: 'acct_1',
      extra: { paymentId: 'pay_test456' },
    })

    expect(signals).toHaveLength(1)
    expect(signals[0]!.signalType).toBe('card_fingerprint')
    expect(signals[0]!.rawValue).toBe('card_xyz789')
    expect(signals[0]!.linkTier).toBe('hard')
    expect(signals[0]!.linkable).toBe(true)
    expect(signals[0]!.confidence).toBe(0.95)
  })

  it('returns empty when no paymentId in extra', async () => {
    const client = makeClient()
    const source = new RazorpayCardSignalSource({ client })
    const signals = await source.collectSignals({ appId: 'app1', accountId: 'acct_1' })
    expect(signals).toEqual([])
    expect(client.fetchPayment).not.toHaveBeenCalled()
  })

  it('returns empty when payment has no card_id', async () => {
    const client = makeClient({
      fetchPayment: vi.fn().mockResolvedValue({
        id: 'pay_upi',
        entity: 'payment',
        amount: 100,
        currency: 'INR',
        status: 'captured',
        method: 'upi',
        card_id: null,
      }),
    })
    const source = new RazorpayCardSignalSource({ client })
    const signals = await source.collectSignals({
      appId: 'app1',
      accountId: 'acct_1',
      extra: { paymentId: 'pay_upi' },
    })
    expect(signals).toEqual([])
  })

  it('returns empty on API error', async () => {
    const client = makeClient({
      fetchPayment: vi.fn().mockRejectedValue(new Error('razorpay error')),
    })
    const source = new RazorpayCardSignalSource({ client })
    const signals = await source.collectSignals({
      appId: 'app1',
      accountId: 'acct_1',
      extra: { paymentId: 'pay_fail' },
    })
    expect(signals).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// RazorpayCardCheckFlow
// ---------------------------------------------------------------------------

describe('RazorpayCardCheckFlow', () => {
  const KEY_SECRET = 'test_key_secret_32chars_padded!!'
  const hasher = createHasher('hmac_secret_for_hashing')

  function makeFlow(clientOverrides: Partial<{ [K in keyof RazorpayClient]: unknown }> = {}) {
    const db = createInMemoryDatabase()
    const guard = {
      recordVerifiedSignals: vi.fn().mockResolvedValue({
        merged: false,
        frozen: false,
        clusterId: null,
        frozenGrantIds: [],
        tier: 'allow',
        score: 0,
        reasons: [],
      }),
    }
    const client = makeClient(clientOverrides)
    const flow = new RazorpayCardCheckFlow({
      client,
      keySecret: KEY_SECRET,
      guard,
      db,
      hasher,
      appId: 'app1',
    })
    return { flow, db, client, guard }
  }

  it('createOrder returns orderId and 100 paise amount', async () => {
    const { flow } = makeFlow()
    const result = await flow.createOrder()
    expect(result.orderId).toBe('order_test123')
    expect(result.amount).toBe(100)
    expect(result.currency).toBe('INR')
  })

  it('verifyAndRelease rejects mismatched signature', async () => {
    const { flow } = makeFlow()
    const result = await flow.verifyAndRelease({
      orderId: 'order_test123',
      paymentId: 'pay_test456',
      signature: 'bad_signature',
      grantId: 'grant_1',
      accountId: 'acct_1',
    })
    expect(result.verified).toBe(false)
    expect(result.error).toBe('SIGNATURE_MISMATCH')
  })

  it('verifyAndRelease rejects wrong signature of same length (timing-safe path)', async () => {
    const { flow } = makeFlow()
    // A correct Razorpay signature is a 64-char lowercase hex string (SHA-256).
    // Submitting a different 64-char hex value must still be rejected.
    const wrongButSameLength = '0'.repeat(64)
    const result = await flow.verifyAndRelease({
      orderId: 'order_test123',
      paymentId: 'pay_test456',
      signature: wrongButSameLength,
      grantId: 'grant_1',
      accountId: 'acct_1',
    })
    expect(result.verified).toBe(false)
    expect(result.error).toBe('SIGNATURE_MISMATCH')
  })

  it('verifyAndRelease with correct signature calls guard with hashed card signal and releases grant', async () => {
    const orderId = 'order_test123'
    const paymentId = 'pay_test456'
    const correctSig = createHmac('sha256', KEY_SECRET)
      .update(`${orderId}|${paymentId}`)
      .digest('hex')

    const { flow, db, guard } = makeFlow()

    // Insert a pending grant
    await db.transaction(async (tx) => {
      await tx.grants.insert({
        appId: 'app1',
        accountId: 'acct_1',
        benefitType: 'trial',
        amount: 100,
      })
    })

    // Get grant id from store
    const grantId = Array.from(db.store.grants.values())[0]!.id

    const result = await flow.verifyAndRelease({
      orderId,
      paymentId,
      signature: correctSig,
      grantId,
      accountId: 'acct_1',
    })

    expect(result.verified).toBe(true)
    expect(result.released).toBe(true)
    expect(result.refunded).toBe(true)

    // Guard was called with card signal — valueHash must be a hash, not the raw card_id
    expect(guard.recordVerifiedSignals).toHaveBeenCalledOnce()
    const callArgs = guard.recordVerifiedSignals.mock.calls[0]![0]
    expect(callArgs.appId).toBe('app1')
    expect(callArgs.accountId).toBe('acct_1')
    expect(callArgs.signals).toHaveLength(1)
    const sig = callArgs.signals[0]!
    expect(sig.signalType).toBe('card_fingerprint')
    expect(sig.valueHash).not.toBe('card_xyz789')
    expect(sig.valueHash).toMatch(/^v\d+:/)
  })

  it('releases grant even when refund fails', async () => {
    const orderId = 'order_test123'
    const paymentId = 'pay_test456'
    const sig = createHmac('sha256', KEY_SECRET).update(`${orderId}|${paymentId}`).digest('hex')

    const { flow, db } = makeFlow({
      refundPayment: vi.fn().mockRejectedValue(new Error('refund failed')),
    })

    await db.transaction(async (tx) => {
      await tx.grants.insert({
        appId: 'app1',
        accountId: 'acct_1',
        benefitType: 'trial',
        amount: 100,
      })
    })
    const grantId = Array.from(db.store.grants.values())[0]!.id

    const result = await flow.verifyAndRelease({
      orderId,
      paymentId,
      signature: sig,
      grantId,
      accountId: 'acct_1',
    })

    expect(result.verified).toBe(true)
    expect(result.released).toBe(true)
    expect(result.refunded).toBe(false)
  })

  it('returns NO_CARD_ID when payment is not a card', async () => {
    const orderId = 'order_test123'
    const paymentId = 'pay_upi'
    const sig = createHmac('sha256', KEY_SECRET).update(`${orderId}|${paymentId}`).digest('hex')

    const { flow } = makeFlow({
      fetchPayment: vi.fn().mockResolvedValue({
        id: paymentId,
        entity: 'payment',
        amount: 100,
        currency: 'INR',
        status: 'captured',
        method: 'upi',
        card_id: null,
      }),
    })

    const result = await flow.verifyAndRelease({
      orderId,
      paymentId,
      signature: sig,
      grantId: 'g1',
      accountId: 'acct_1',
    })

    expect(result.verified).toBe(true)
    expect(result.released).toBe(false)
    expect(result.error).toBe('NO_CARD_ID')
  })
})
