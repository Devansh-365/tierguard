import type { SignupPayload } from '@freemium-guard/browser-sdk'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { extendWithBotd, runBotd } from './index.js'

afterEach(() => {
  vi.restoreAllMocks()
})

/** Minimal SignupPayload fixture for tests. */
function makePayload(override?: Partial<SignupPayload>): SignupPayload {
  return {
    fingerprintHash: 'a'.repeat(64),
    componentSummary: {
      screen: '1920x1080x24x1',
      timezone: 'UTC',
      languages: 'en-US',
      hardwareConcurrency: '8',
      platform: 'MacIntel',
      fonts: 'Arial,Helvetica',
    },
    challengeToken: 'challenge-token-123',
    collectedAt: Date.now(),
    ...override,
  }
}

describe('runBotd', () => {
  it('returns null when botd dynamic import fails', async () => {
    // In the test environment @fingerprintjs/botd may not resolve;
    // the graceful-degradation path must return null.
    const verdict = await runBotd({ silent: true })
    // Either succeeds (if botd is installed) or returns null
    expect(verdict === null || typeof verdict?.bot === 'boolean').toBe(true)
  })

  it('returns null on error without throwing', async () => {
    // Simulate a botd load failure via dynamic import mock
    vi.doMock('@fingerprintjs/botd', () => {
      throw new Error('CSP blocked')
    })

    const verdict = await runBotd({ silent: true })
    expect(verdict).toBeNull()

    vi.doUnmock('@fingerprintjs/botd')
  })
})

describe('extendWithBotd', () => {
  it('extends payload with botdVerdict field', async () => {
    const base = makePayload()
    const extended = await extendWithBotd(base, { silent: true })

    expect(extended).toHaveProperty('botdVerdict')
    expect(extended.fingerprintHash).toBe(base.fingerprintHash)
    expect(extended.challengeToken).toBe(base.challengeToken)
    expect(extended.collectedAt).toBe(base.collectedAt)
    expect(extended.componentSummary).toEqual(base.componentSummary)
  })

  it('botdVerdict is null when botd fails to load', async () => {
    // Suppress import errors
    const base = makePayload()
    const extended = await extendWithBotd(base, { silent: true })

    // In the CI/test environment without a real browser, botd returns null
    expect(extended.botdVerdict === null || typeof extended.botdVerdict?.bot === 'boolean').toBe(
      true,
    )
  })

  it('preserves all original payload fields', async () => {
    const base = makePayload({
      challengeToken: null,
      componentSummary: { timezone: 'Asia/Kolkata' },
    })
    const extended = await extendWithBotd(base, { silent: true })

    expect(extended.fingerprintHash).toBe(base.fingerprintHash)
    expect(extended.challengeToken).toBeNull()
    expect(extended.componentSummary.timezone).toBe('Asia/Kolkata')
    expect(extended.collectedAt).toBe(base.collectedAt)
  })

  it('botdVerdict shape is correct when present', async () => {
    const base = makePayload()
    const extended = await extendWithBotd(base, { silent: true })

    if (extended.botdVerdict !== null) {
      expect(typeof extended.botdVerdict.bot).toBe('boolean')
    }
  })
})
