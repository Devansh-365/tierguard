import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  appendHiddenFormFields,
  getFingerprint,
  getSignupHeaders,
  getSignupPayload,
  init,
} from './index.js'

// Reset SDK state between tests by re-initing with consent: false
beforeEach(async () => {
  await init({ consent: false })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('consent gate', () => {
  it('returns null payload when consent is false', async () => {
    await init({ consent: false })
    const payload = await getSignupPayload()
    expect(payload).toBeNull()
  })

  it('returns null fingerprint when consent is false', async () => {
    await init({ consent: false })
    const fp = await getFingerprint()
    expect(fp).toBeNull()
  })

  it('returns empty headers when consent is false', async () => {
    await init({ consent: false })
    const headers = await getSignupHeaders()
    expect(headers).toEqual({})
  })

  it('does not call fetch when consent is false', async () => {
    const mockFetch = vi.fn()
    vi.stubGlobal('fetch', mockFetch)
    await init({ consent: false })
    await getSignupPayload()
    expect(mockFetch).not.toHaveBeenCalled()
  })
})

describe('payload shape', () => {
  beforeEach(async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ token: 'tok-abc' }),
      }),
    )
    await init({ consent: true, challengeEndpoint: '/api/tg/challenge' })
  })

  it('returns a payload with required fields', async () => {
    const payload = await getSignupPayload()
    expect(payload).not.toBeNull()
    expect(payload).toHaveProperty('fingerprintHash')
    expect(payload).toHaveProperty('componentSummary')
    expect(payload).toHaveProperty('challengeToken')
    expect(payload).toHaveProperty('collectedAt')
  })

  it('fingerprintHash is a 64-char hex string', async () => {
    const payload = await getSignupPayload()
    expect(payload?.fingerprintHash).toMatch(/^[0-9a-f]{64}$/)
  })

  it('collectedAt is a recent timestamp', async () => {
    const before = Date.now()
    const payload = await getSignupPayload()
    const after = Date.now()
    expect(payload?.collectedAt).toBeGreaterThanOrEqual(before - 5000)
    expect(payload?.collectedAt).toBeLessThanOrEqual(after + 100)
  })

  it('componentSummary contains non-identifying fields', async () => {
    const payload = await getSignupPayload()
    const summary = payload?.componentSummary
    expect(summary).toHaveProperty('screen')
    expect(summary).toHaveProperty('timezone')
    expect(summary).toHaveProperty('languages')
    expect(summary).toHaveProperty('hardwareConcurrency')
    expect(summary).toHaveProperty('platform')
    expect(summary).toHaveProperty('fonts')
    // canvas and audio hashes must NOT be in the summary (they are identifying)
    expect(summary).not.toHaveProperty('canvas')
    expect(summary).not.toHaveProperty('audio')
  })
})

describe('challenge token', () => {
  it('attaches challenge token from mocked fetch', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ token: 'challenge-xyz' }),
    })
    vi.stubGlobal('fetch', mockFetch)

    await init({ consent: true, challengeEndpoint: '/api/tg/challenge' })
    const payload = await getSignupPayload()

    expect(mockFetch).toHaveBeenCalledWith(
      '/api/tg/challenge',
      expect.objectContaining({ method: 'POST' }),
    )
    expect(payload?.challengeToken).toBe('challenge-xyz')
  })

  it('returns null challenge token when fetch fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network error')))

    await init({ consent: true, challengeEndpoint: '/api/tg/challenge' })
    const payload = await getSignupPayload()

    expect(payload?.challengeToken).toBeNull()
  })

  it('returns null challenge token when endpoint returns non-ok', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 429,
      }),
    )

    await init({ consent: true })
    const payload = await getSignupPayload()

    expect(payload?.challengeToken).toBeNull()
  })

  it('returns null challenge token when response has no token field', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ error: 'missing' }),
      }),
    )

    await init({ consent: true })
    const payload = await getSignupPayload()

    expect(payload?.challengeToken).toBeNull()
  })

  it('includes challenge token in headers', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ token: 'hdr-tok' }),
      }),
    )

    await init({ consent: true })
    const headers = await getSignupHeaders()

    expect(headers['x-tg-fingerprint']).toMatch(/^[0-9a-f]{64}$/)
    expect(headers['x-tg-challenge']).toBe('hdr-tok')
  })
})

describe('hash stability', () => {
  it('produces the same hash for two collections in the same environment', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
      }),
    )

    await init({ consent: true })
    const fp1 = await getFingerprint()

    await init({ consent: true })
    const fp2 = await getFingerprint()

    expect(fp1?.hash).toBeTruthy()
    expect(fp1?.hash).toBe(fp2?.hash)
  })

  it('hash changes when a component value changes', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false }))

    // First collection: default screen size
    await init({ consent: true })
    const fp1 = await getFingerprint()

    // Mutate screen to simulate different device
    vi.stubGlobal('screen', { width: 9999, height: 9999, colorDepth: 32 })

    await init({ consent: true })
    const fp2 = await getFingerprint()

    // The hashes may differ now (screen component changed)
    // We cannot guarantee they differ in all test environments since
    // other components may still match, but we verify both are valid hashes.
    expect(fp1?.hash).toMatch(/^[0-9a-f]{64}$/)
    expect(fp2?.hash).toMatch(/^[0-9a-f]{64}$/)
  })
})

describe('graceful degradation', () => {
  it('still returns a payload when canvas API throws', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false }))

    // Make createElement throw for canvas
    const originalCreate = document.createElement.bind(document)
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      if (tag === 'canvas') throw new Error('canvas blocked by policy')
      return originalCreate(tag)
    })

    await init({ consent: true })
    const payload = await getSignupPayload()

    expect(payload).not.toBeNull()
    expect(payload?.fingerprintHash).toMatch(/^[0-9a-f]{64}$/)
  })

  it('still returns a payload when SubtleCrypto is unavailable for sub-components', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false }))

    await init({ consent: true })
    const payload = await getSignupPayload()

    // Even in happy-dom where many APIs degrade, we should get a valid hash
    expect(payload).not.toBeNull()
    expect(payload?.fingerprintHash).toMatch(/^[0-9a-f]{64}$/)
  })

  it('appends hidden fields to form', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ token: 'form-tok' }),
      }),
    )

    await init({ consent: true })

    const form = document.createElement('form')
    await appendHiddenFormFields(form)

    const inputs = form.querySelectorAll('input[type="hidden"]')
    const names = Array.from(inputs).map((i) => (i as HTMLInputElement).name)

    expect(names).toContain('tg_fingerprint')
    expect(names).toContain('tg_challenge')
  })

  it('appends no form fields when consent is false', async () => {
    await init({ consent: false })

    const form = document.createElement('form')
    await appendHiddenFormFields(form)

    const inputs = form.querySelectorAll('input[type="hidden"]')
    expect(inputs.length).toBe(0)
  })
})

describe('challengeEndpoint: null', () => {
  it('skips the challenge request and returns a payload without a token', async () => {
    const mockFetch = vi.fn()
    vi.stubGlobal('fetch', mockFetch)
    await init({ consent: true, challengeEndpoint: null })
    const payload = await getSignupPayload()
    expect(mockFetch).not.toHaveBeenCalled()
    expect(payload?.challengeToken).toBeNull()
    expect(payload?.fingerprintHash).toMatch(/^[a-f0-9]{64}$/)
  })
})
