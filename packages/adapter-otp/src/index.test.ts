import type { OtpProvider } from '@freemium-guard/shared'
import { createHasher } from '@freemium-guard/shared'
import { createInMemoryDatabase } from '@freemium-guard/shared/testing'
import { describe, expect, it, vi } from 'vitest'
import { MSG91Provider } from './msg91.js'
import { OtpVerificationService } from './otp-service.js'
import { InMemoryOtpRateLimiter } from './rate-limiter.js'
import { TwilioVerifyProvider } from './twilio-verify.js'

// ---------------------------------------------------------------------------
// InMemoryOtpRateLimiter
// ---------------------------------------------------------------------------

describe('InMemoryOtpRateLimiter', () => {
  it('allows sends up to the limit', () => {
    const limiter = new InMemoryOtpRateLimiter({ maxSends: 3, windowMs: 60_000 })
    expect(limiter.checkAndRecord('hash_1')).toBe(true)
    expect(limiter.checkAndRecord('hash_1')).toBe(true)
    expect(limiter.checkAndRecord('hash_1')).toBe(true)
    expect(limiter.checkAndRecord('hash_1')).toBe(false)
  })

  it('allows different phone hashes independently', () => {
    const limiter = new InMemoryOtpRateLimiter({ maxSends: 1, windowMs: 60_000 })
    expect(limiter.checkAndRecord('hash_a')).toBe(true)
    expect(limiter.checkAndRecord('hash_b')).toBe(true)
    expect(limiter.checkAndRecord('hash_a')).toBe(false)
  })

  it('resets correctly', () => {
    const limiter = new InMemoryOtpRateLimiter({ maxSends: 1, windowMs: 60_000 })
    limiter.checkAndRecord('hash_x')
    expect(limiter.checkAndRecord('hash_x')).toBe(false)
    limiter.reset()
    expect(limiter.checkAndRecord('hash_x')).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// TwilioVerifyProvider (mocked fetch)
// ---------------------------------------------------------------------------

describe('TwilioVerifyProvider', () => {
  function makeProvider() {
    return new TwilioVerifyProvider({
      accountSid: 'ACtest',
      authToken: 'test_token',
      serviceSid: 'VAtest',
      channel: 'sms',
    })
  }

  it('sendOtp returns success with verificationId on pending status', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ sid: 'VE_sid_123', status: 'pending' }),
    })
    vi.stubGlobal('fetch', mockFetch)

    const provider = makeProvider()
    const result = await provider.sendOtp('+919876543210')

    expect(result.success).toBe(true)
    expect(result.verificationId).toBe('VE_sid_123')
    expect(mockFetch).toHaveBeenCalledWith(
      expect.stringContaining('/Services/VAtest/Verifications'),
      expect.objectContaining({ method: 'POST' }),
    )

    vi.unstubAllGlobals()
  })

  it('sendOtp returns failure on API error', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: false,
      json: async () => ({ message: 'Invalid parameter: To' }),
    })
    vi.stubGlobal('fetch', mockFetch)

    const provider = makeProvider()
    const result = await provider.sendOtp('+10000000000')

    expect(result.success).toBe(false)
    expect(result.error).toContain('Invalid parameter')

    vi.unstubAllGlobals()
  })

  it('verifyOtp returns success when status is approved', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ status: 'approved' }),
    })
    vi.stubGlobal('fetch', mockFetch)

    const provider = makeProvider()
    // verificationId format: 'sid:phone'
    const result = await provider.verifyOtp('VE_sid_123:+919876543210', '123456')

    expect(result.success).toBe(true)
    expect(mockFetch).toHaveBeenCalledWith(
      expect.stringContaining('/VerificationCheck'),
      expect.objectContaining({ method: 'POST' }),
    )

    vi.unstubAllGlobals()
  })

  it('verifyOtp returns failure when status is not approved', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ status: 'pending' }),
    })
    vi.stubGlobal('fetch', mockFetch)

    const provider = makeProvider()
    const result = await provider.verifyOtp('VE_sid_123:+919876543210', 'wrong_code')

    expect(result.success).toBe(false)

    vi.unstubAllGlobals()
  })
})

// ---------------------------------------------------------------------------
// MSG91Provider (mocked fetch)
// ---------------------------------------------------------------------------

describe('MSG91Provider', () => {
  function makeProvider() {
    return new MSG91Provider({
      authKey: 'test_authkey_123',
      templateId: 'tmpl_test_456',
      otpLength: 6,
      otpExpiry: 10,
    })
  }

  it('sendOtp sends to MSG91 and returns verificationId with mobile', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        type: 'success',
        message: 'OTP sent successfully.',
        request_id: 'req_123',
      }),
    })
    vi.stubGlobal('fetch', mockFetch)

    const provider = makeProvider()
    const result = await provider.sendOtp('+919876543210')

    expect(result.success).toBe(true)
    // verificationId includes the mobile (without +) for verify step
    expect(result.verificationId).toContain('919876543210')
    expect(mockFetch).toHaveBeenCalledWith(
      expect.stringContaining('/otp'),
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ authkey: 'test_authkey_123' }),
      }),
    )

    vi.unstubAllGlobals()
  })

  it('sendOtp returns failure when MSG91 returns error type', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ type: 'error', message: 'Invalid auth key' }),
    })
    vi.stubGlobal('fetch', mockFetch)

    const provider = makeProvider()
    const result = await provider.sendOtp('+919876543210')

    expect(result.success).toBe(false)
    expect(result.error).toBe('Invalid auth key')

    vi.unstubAllGlobals()
  })

  it('verifyOtp returns success on matching OTP', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ type: 'success', message: 'OTP verified successfully.' }),
    })
    vi.stubGlobal('fetch', mockFetch)

    const provider = makeProvider()
    const result = await provider.verifyOtp('req_123:919876543210', '123456')

    expect(result.success).toBe(true)
    expect(mockFetch).toHaveBeenCalledWith(
      expect.stringContaining('/otp/verify'),
      expect.objectContaining({ method: 'GET' }),
    )

    vi.unstubAllGlobals()
  })

  it('verifyOtp returns failure on wrong OTP', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ type: 'error', message: 'OTP not matched' }),
    })
    vi.stubGlobal('fetch', mockFetch)

    const provider = makeProvider()
    const result = await provider.verifyOtp('req_123:919876543210', '999999')

    expect(result.success).toBe(false)
    expect(result.error).toBe('OTP not matched')

    vi.unstubAllGlobals()
  })
})

// ---------------------------------------------------------------------------
// OtpVerificationService: OTP send/verify + phone signal + grant release
// ---------------------------------------------------------------------------

describe('OtpVerificationService', () => {
  const hasher = createHasher('hmac_secret_for_testing')

  function makeService(providerOverrides: Partial<Record<string, ReturnType<typeof vi.fn>>> = {}) {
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
    const provider = {
      name: 'mock_otp',
      sendOtp: vi.fn().mockResolvedValue({ success: true, verificationId: 'vid_123' }),
      verifyOtp: vi.fn().mockResolvedValue({ success: true }),
      ...providerOverrides,
    } as unknown as OtpProvider
    const service = new OtpVerificationService({
      provider,
      guard,
      db,
      hasher,
      appId: 'app1',
      defaultCountryCode: '91',
    })
    return { db, provider, service, guard }
  }

  it('sendOtp normalizes to E.164 and delegates to provider', async () => {
    const { service, provider } = makeService()
    const result = await service.sendOtp('9876543210')
    expect(result.success).toBe(true)
    expect(result.normalizedPhone).toBe('+919876543210')
    expect(provider.sendOtp).toHaveBeenCalledWith('+919876543210')
  })

  it('sendOtp returns INVALID_PHONE for unparseable number', async () => {
    const { service } = makeService()
    const result = await service.sendOtp('not_a_phone')
    expect(result.success).toBe(false)
    expect(result.error).toBe('INVALID_PHONE')
  })

  it('sendOtp enforces rate limit per phone hash', async () => {
    const rateLimiter = new InMemoryOtpRateLimiter({ maxSends: 2, windowMs: 60_000 })
    const db = createInMemoryDatabase()
    const guard = { recordVerifiedSignals: vi.fn().mockResolvedValue({}) }
    const provider = {
      name: 'mock',
      sendOtp: vi.fn().mockResolvedValue({ success: true, verificationId: 'v1' }),
      verifyOtp: vi.fn(),
    }
    const service = new OtpVerificationService({
      provider,
      guard,
      db,
      hasher,
      appId: 'app1',
      rateLimiter,
    })

    expect((await service.sendOtp('+919876543210')).success).toBe(true)
    expect((await service.sendOtp('+919876543210')).success).toBe(true)
    const blocked = await service.sendOtp('+919876543210')
    expect(blocked.success).toBe(false)
    expect(blocked.error).toBe('OTP_RATE_LIMIT_EXCEEDED')
    // Rate limit is by hash, not raw phone, so provider only called twice
    expect(provider.sendOtp).toHaveBeenCalledTimes(2)
  })

  it('verifyAndRelease calls guard with hashed phone signal and releases grant', async () => {
    const { service, db, guard } = makeService()

    // Insert a pending grant
    await db.transaction(async (tx) => {
      await tx.grants.insert({
        appId: 'app1',
        accountId: 'acct_1',
        benefitType: 'trial',
        amount: 100,
      })
    })
    const grantId = Array.from(db.store.grants.values())[0]!.id

    const result = await service.verifyAndRelease({
      rawPhone: '9876543210',
      code: '123456',
      verificationId: 'vid_123',
      grantId,
      accountId: 'acct_1',
    })

    expect(result.verified).toBe(true)
    expect(result.released).toBe(true)
    expect(result.normalizedPhone).toBe('+919876543210')

    // Guard was called with phone signal — valueHash must be a hash, not the raw phone
    expect(guard.recordVerifiedSignals).toHaveBeenCalledOnce()
    const callArgs = guard.recordVerifiedSignals.mock.calls[0]![0]
    expect(callArgs.appId).toBe('app1')
    expect(callArgs.accountId).toBe('acct_1')
    expect(callArgs.signals).toHaveLength(1)
    const sig = callArgs.signals[0]!
    expect(sig.signalType).toBe('phone')
    expect(sig.valueHash).not.toBe('+919876543210')
    expect(sig.valueHash).toMatch(/^v\d+:/)
    expect(sig.linkable).toBe(true)

    // Grant should now be released
    const grant = db.store.grants.get(grantId)
    expect(grant?.status).toBe('released')
  })

  it('verifyAndRelease returns verified=false on wrong OTP', async () => {
    const { service, guard } = makeService({
      verifyOtp: vi.fn().mockResolvedValue({ success: false, error: 'OTP not matched' }),
    })

    const result = await service.verifyAndRelease({
      rawPhone: '9876543210',
      code: 'wrong',
      verificationId: 'vid_123',
      grantId: 'grant_1',
      accountId: 'acct_1',
    })

    expect(result.verified).toBe(false)
    expect(result.released).toBe(false)
    expect(result.error).toContain('OTP not matched')

    // Guard must NOT be called on OTP failure
    expect(guard.recordVerifiedSignals).not.toHaveBeenCalled()
  })

  it('verifyAndRelease returns INVALID_PHONE for bad phone', async () => {
    const { service } = makeService()
    const result = await service.verifyAndRelease({
      rawPhone: 'invalid',
      code: '123456',
      verificationId: 'vid_123',
      grantId: 'grant_1',
      accountId: 'acct_1',
    })
    expect(result.verified).toBe(false)
    expect(result.error).toBe('INVALID_PHONE')
  })
})
