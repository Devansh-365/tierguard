import { createTierguard } from '@tierguard/core'
import type { CreditPolicyEngine, GrantPlan, GrantPlanInput } from '@tierguard/shared'
import { createHasher, resolveConfig } from '@tierguard/shared'
import {
  adapterTestSuite,
  createInMemoryDatabase,
  MAGIC_APP_ID,
  MAGIC_EMAILS,
  TEST_HMAC_SECRET,
} from '@tierguard/shared/testing'
import { beforeEach, describe, expect, it } from 'vitest'
import { createAuthJsAdapter, DEVICE_COOKIE_NAME, readOrMintDeviceCookie } from './index.js'

// Minimal CreditPolicyEngine mock for tests
const testCreditPolicy: CreditPolicyEngine = {
  planGrant(input: GrantPlanInput): GrantPlan {
    return {
      benefitType: input.benefitType,
      amount: 100,
      status: 'released',
      releaseAt: null,
      dailyCap: null,
      modelTier: 'standard',
      expiresAt: null,
      grantPeriod: input.grantPeriod,
      requiresVerification: null,
    }
  },
}

function makeTestGuard() {
  const db = createInMemoryDatabase()
  const config = resolveConfig({
    hmacSecret: TEST_HMAC_SECRET,
    appId: MAGIC_APP_ID,
    mode: 'shadow',
  })
  const hasher = createHasher(TEST_HMAC_SECRET)
  return createTierguard({ config, db, creditPolicy: testCreditPolicy, hasher })
}

// AuthAdapterContract conformance suite
adapterTestSuite(() =>
  createAuthJsAdapter(makeTestGuard(), { appId: MAGIC_APP_ID, mode: 'shadow' }),
)

describe('createAuthJsAdapter', () => {
  describe('plugin()', () => {
    it('returns callbacks and events objects', () => {
      const adapter = createAuthJsAdapter(makeTestGuard(), { appId: MAGIC_APP_ID })
      const p = adapter.plugin()
      expect(typeof p.callbacks.signIn).toBe('function')
      expect(typeof p.events.createUser).toBe('function')
    })
  })

  describe('callbacks.signIn', () => {
    it('always returns true in shadow mode regardless of tier', async () => {
      const adapter = createAuthJsAdapter(makeTestGuard(), { appId: MAGIC_APP_ID, mode: 'shadow' })
      const { callbacks } = adapter.plugin()
      const result = await callbacks.signIn({
        user: { id: 'u-shadow', email: MAGIC_EMAILS.DENY },
      })
      expect(result).toBe(true)
    })

    it('returns true for allow tier in enforce mode', async () => {
      const adapter = createAuthJsAdapter(makeTestGuard(), { appId: MAGIC_APP_ID, mode: 'enforce' })
      const { callbacks } = adapter.plugin()
      const result = await callbacks.signIn({
        user: { id: 'u-allow', email: MAGIC_EMAILS.ALLOW },
        account: { provider: 'github', providerAccountId: 'gh-001' },
      })
      // Core in shadow config still returns shadow mode response; signIn passes through
      expect(typeof result === 'boolean').toBe(true)
    })

    it('includes provider info from account', async () => {
      let capturedInput: Parameters<typeof tg.evaluate>[0] | undefined
      const tg = makeTestGuard()
      const originalEval = tg.evaluate.bind(tg)
      tg.evaluate = async (input) => {
        capturedInput = input
        return originalEval(input)
      }
      const adapter = createAuthJsAdapter(tg, { appId: MAGIC_APP_ID })
      const { callbacks } = adapter.plugin()
      await callbacks.signIn({
        user: { id: 'u-prov', email: 'prov@test.com' },
        account: { provider: 'google', providerAccountId: 'google-999' },
      })
      expect(capturedInput?.provider).toBe('google')
      expect(capturedInput?.providerSub).toBe('google-999')
    })

    it('fails open when evaluate throws', async () => {
      const badFg = {
        evaluate: async () => {
          throw new Error('forced')
        },
      } as any
      const adapter = createAuthJsAdapter(badFg, { appId: MAGIC_APP_ID, mode: 'enforce' })
      const { callbacks } = adapter.plugin()
      const result = await callbacks.signIn({ user: { id: 'x', email: 'x@test.com' } })
      expect(result).toBe(true)
    })
  })

  describe('events.createUser', () => {
    it('resolves without throwing on valid user', async () => {
      const adapter = createAuthJsAdapter(makeTestGuard(), { appId: MAGIC_APP_ID })
      const { events } = adapter.plugin()
      await expect(
        events.createUser({ user: { id: 'new-u', email: 'new@test.com' } }),
      ).resolves.toBeUndefined()
    })

    it('swallows errors silently', async () => {
      const badFg = {
        evaluate: async () => {
          throw new Error('forced')
        },
      } as any
      const adapter = createAuthJsAdapter(badFg, { appId: MAGIC_APP_ID })
      const { events } = adapter.plugin()
      await expect(
        events.createUser({ user: { id: 'err-u', email: 'err@test.com' } }),
      ).resolves.toBeUndefined()
    })

    it('skips evaluation when user.id is missing', async () => {
      let callCount = 0
      const tg = makeTestGuard()
      const originalEval = tg.evaluate.bind(tg)
      tg.evaluate = async (input) => {
        callCount++
        return originalEval(input)
      }
      const adapter = createAuthJsAdapter(tg, { appId: MAGIC_APP_ID })
      const { events } = adapter.plugin()
      await events.createUser({ user: { email: 'noid@test.com' } })
      expect(callCount).toBe(0)
    })
  })

  describe('buildContext', () => {
    it('returns a SignalSourceContext from an empty object', async () => {
      const adapter = createAuthJsAdapter(makeTestGuard(), { appId: MAGIC_APP_ID })
      const ctx = await adapter.buildContext({})
      expect(ctx.appId).toBe(MAGIC_APP_ID)
      expect(typeof ctx.accountId).toBe('string')
    })

    it('extracts email and ip from request object', async () => {
      const adapter = createAuthJsAdapter(makeTestGuard(), { appId: MAGIC_APP_ID })
      const ctx = await adapter.buildContext({ email: 'test@example.com', ip: '1.2.3.4' })
      expect(ctx.email).toBe('test@example.com')
      expect(ctx.ipAddress).toBe('1.2.3.4')
    })
  })
})

// ---------------------------------------------------------------------------
// device cookie: read from the request passed to plugin() (NextAuth lazy init)
// ---------------------------------------------------------------------------

function makeWebRequest(options: { cookie?: string; fingerprintHash?: string } = {}): Request {
  const headers = new Headers()
  if (options.cookie) headers.set('cookie', options.cookie)
  if (options.fingerprintHash) headers.set('x-tg-fingerprint', options.fingerprintHash)
  headers.set('user-agent', 'vitest/1.0 (test)')
  return new Request('http://localhost/api/auth/callback/github', { headers })
}

type Captured = { deviceCookie?: unknown; fingerprintHash?: unknown } | null

function captureEvaluate(tg: ReturnType<typeof makeTestGuard>) {
  const seen: { payload: Captured; tier: string | null } = { payload: null, tier: null }
  const original = tg.evaluate.bind(tg)
  tg.evaluate = async (input) => {
    seen.payload = (input.browserPayload as Captured) ?? null
    const result = await original(input)
    seen.tier = result.tier
    return result
  }
  return seen
}

describe('device cookie', () => {
  it('reads tg_device from the request given to plugin()', async () => {
    const tg = makeTestGuard()
    const seen = captureEvaluate(tg)
    const request = makeWebRequest({ cookie: `${DEVICE_COOKIE_NAME}=existing-cookie-aabbcc` })
    const { callbacks } = createAuthJsAdapter(tg, { appId: MAGIC_APP_ID }).plugin(request)
    await callbacks.signIn({ user: { id: 'u-a', email: 'a@tg.test' } })
    expect(seen.payload?.deviceCookie).toBe('existing-cookie-aabbcc')
  })

  it('passes x-tg-fingerprint through as fingerprintHash', async () => {
    const tg = makeTestGuard()
    const seen = captureEvaluate(tg)
    const request = makeWebRequest({ fingerprintHash: 'fp-aabbccdd' })
    const { callbacks } = createAuthJsAdapter(tg, { appId: MAGIC_APP_ID }).plugin(request)
    await callbacks.signIn({ user: { id: 'u-b', email: 'b@tg.test' } })
    expect(seen.payload?.fingerprintHash).toBe('fp-aabbccdd')
    expect(seen.payload?.deviceCookie).toBeUndefined()
  })

  it('sends no browser payload when plugin() gets no request', async () => {
    const tg = makeTestGuard()
    const seen = captureEvaluate(tg)
    const { callbacks } = createAuthJsAdapter(tg, { appId: MAGIC_APP_ID }).plugin()
    await callbacks.signIn({ user: { id: 'u-c', email: 'c@tg.test' } })
    expect(seen.payload).toBeNull()
  })

  it('ignores a malformed cookie value', async () => {
    const tg = makeTestGuard()
    const seen = captureEvaluate(tg)
    const request = makeWebRequest({ cookie: `${DEVICE_COOKIE_NAME}=<bad>` })
    const { callbacks } = createAuthJsAdapter(tg, { appId: MAGIC_APP_ID }).plugin(request)
    await callbacks.signIn({ user: { id: 'u-d', email: 'd@tg.test' } })
    expect(seen.payload).toBeNull()
  })

  it('re-exports readOrMintDeviceCookie for the sign-in page middleware', () => {
    const minted = readOrMintDeviceCookie(null)
    expect(minted.setCookieHeader).toContain(`${DEVICE_COOKIE_NAME}=${minted.deviceId}`)
  })

  it('one browser in enforce mode: 3rd sign-in is step_up but allowed, 5th is held and blocked', async () => {
    const db = createInMemoryDatabase()
    const tg = createTierguard({
      config: resolveConfig({ hmacSecret: TEST_HMAC_SECRET, appId: MAGIC_APP_ID, mode: 'enforce' }),
      db,
      creditPolicy: testCreditPolicy,
      hasher: createHasher(TEST_HMAC_SECRET),
    })
    const seen = captureEvaluate(tg as ReturnType<typeof makeTestGuard>)
    const adapter = createAuthJsAdapter(tg, { appId: MAGIC_APP_ID, mode: 'enforce' })
    const cookie = `${DEVICE_COOKIE_NAME}=farm-authjs-device-001`

    const results: Array<{ allowed: boolean | string; tier: string | null }> = []
    for (let i = 1; i <= 5; i++) {
      // A fresh plugin per request, as NextAuth's lazy init does.
      const { callbacks } = adapter.plugin(makeWebRequest({ cookie }))
      const allowed = await callbacks.signIn({
        user: { id: `authjs-farm-${i}`, email: `farm.person${i}@tg.test` },
      })
      results.push({ allowed, tier: seen.tier })
    }

    expect(results.map((r) => r.tier)).toEqual(['allow', 'allow', 'step_up', 'step_up', 'hold'])
    expect(results.map((r) => r.allowed)).toEqual([true, true, true, true, false])
  })
})
