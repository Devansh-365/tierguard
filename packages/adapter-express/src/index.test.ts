import { createTierguard } from '@tierguard/core'
import type { CreditPolicyEngine, GrantPlan, GrantPlanInput } from '@tierguard/shared'
import { createHasher, resolveConfig } from '@tierguard/shared'
import {
  adapterTestSuite,
  createInMemoryDatabase,
  MAGIC_APP_ID,
  TEST_HMAC_SECRET,
} from '@tierguard/shared/testing'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  createExpressAdapter,
  DEVICE_COOKIE_NAME,
  type EvaluatedRequest,
  guardMiddleware,
  signupEvaluateMiddleware,
} from './index.js'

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
adapterTestSuite(() => createExpressAdapter(makeTestGuard(), { appId: MAGIC_APP_ID }))

// ---------------------------------------------------------------------------
// Mock Express req/res/next
// ---------------------------------------------------------------------------

function makeMockReq(overrides: Record<string, unknown> = {}) {
  return {
    headers: {},
    ip: '127.0.0.1',
    method: 'POST',
    ...overrides,
  } as unknown as import('express').Request
}

function makeMockRes() {
  let _status = 200
  let _body: unknown = null
  const res = {
    status(code: number) {
      _status = code
      return res
    },
    json(body: unknown) {
      _body = body
      return res
    },
    getStatus: () => _status,
    getBody: () => _body,
  }
  return res as unknown as import('express').Response & {
    getStatus: () => number
    getBody: () => unknown
  }
}

// ---------------------------------------------------------------------------
// guardMiddleware tests
// ---------------------------------------------------------------------------

describe('guardMiddleware', () => {
  describe('with no account ID', () => {
    it('calls next() and skips guard when getAccountId returns null', async () => {
      const db = createInMemoryDatabase()
      let nextCalled = false
      const mw = guardMiddleware({
        db,
        appId: MAGIC_APP_ID,
        getAccountId: () => null,
      })
      await mw(makeMockReq(), makeMockRes(), () => {
        nextCalled = true
      })
      expect(nextCalled).toBe(true)
    })
  })

  describe('with shadow mode', () => {
    it('calls next() regardless of credit balance in shadow mode', async () => {
      // shadow mode: db has no grants, but should still pass through
      const db = createInMemoryDatabase()
      let nextCalled = false
      const mw = guardMiddleware({
        db,
        appId: MAGIC_APP_ID,
        mode: 'shadow',
        getAccountId: () => 'account-shadow-1',
      })
      await mw(makeMockReq(), makeMockRes(), () => {
        nextCalled = true
      })
      expect(nextCalled).toBe(true)
    })
  })

  describe('with enforce mode and no grants', () => {
    it('returns 402 when no grants exist', async () => {
      const db = createInMemoryDatabase()
      let nextCalled = false
      const res = makeMockRes()
      const mw = guardMiddleware({
        db,
        appId: MAGIC_APP_ID,
        mode: 'enforce',
        getAccountId: () => 'account-no-grant',
        cost: 1,
        benefitType: 'credits',
      })
      await mw(makeMockReq(), res, () => {
        nextCalled = false
      })
      expect(nextCalled).toBe(false)
      expect(res.getStatus()).toBe(402)
      const body = res.getBody() as { error: string }
      expect(body.error).toBe('insufficient_credits')
    })
  })

  describe('with enforce mode and sufficient credits', () => {
    it('calls next() and attaches guardResult when credits are available', async () => {
      // Create db with an account and a released grant
      const db = createInMemoryDatabase()
      const config = resolveConfig({
        hmacSecret: TEST_HMAC_SECRET,
        appId: MAGIC_APP_ID,
        mode: 'shadow',
      })
      const hasher = createHasher(TEST_HMAC_SECRET)
      const tg = createTierguard({ config, db, creditPolicy: testCreditPolicy, hasher })

      // Evaluate to create account and grant
      await tg.evaluate({
        appId: MAGIC_APP_ID,
        externalId: 'account-with-credits',
        email: 'w@test.com',
      })

      // Get the internal account UUID (guard() uses internal UUIDs, not externalId)
      const account = Array.from(db.store.accounts.values()).find(
        (a) => a.externalId === 'account-with-credits',
      )
      const internalAccountId = account?.id ?? 'not-found'

      let nextCalled = false
      const req = makeMockReq()
      const res = makeMockRes()
      const mw = guardMiddleware({
        db,
        appId: MAGIC_APP_ID,
        mode: 'enforce',
        getAccountId: () => internalAccountId,
        cost: 1,
        benefitType: 'credits',
      })
      await mw(req, res, () => {
        nextCalled = true
      })
      expect(nextCalled).toBe(true)
    })
  })

  describe('custom onDenied handler', () => {
    it('calls custom onDenied instead of default 402', async () => {
      const db = createInMemoryDatabase()
      let customDeniedCalled = false
      const mw = guardMiddleware({
        db,
        appId: MAGIC_APP_ID,
        mode: 'enforce',
        getAccountId: () => 'account-denied',
        onDenied: (_req, _res, _result) => {
          customDeniedCalled = true
        },
      })
      await mw(makeMockReq(), makeMockRes(), () => {})
      expect(customDeniedCalled).toBe(true)
    })
  })

  describe('failure modes', () => {
    it('fails open when guard throws an error', async () => {
      // Use a db that throws on transaction
      const badDb = {
        transaction: async () => {
          throw new Error('forced db error')
        },
      } as any
      let nextCalled = false
      const mw = guardMiddleware({
        db: badDb,
        appId: MAGIC_APP_ID,
        mode: 'enforce',
        getAccountId: () => 'account-error',
      })
      await mw(makeMockReq(), makeMockRes(), () => {
        nextCalled = true
      })
      expect(nextCalled).toBe(true)
    })
  })
})

// ---------------------------------------------------------------------------
// signupEvaluateMiddleware - device cookie tests
// ---------------------------------------------------------------------------

function makeSignupReq(
  overrides: { cookie?: string; fingerprintHash?: string; challengeToken?: string } = {},
) {
  return {
    headers: {
      ...(overrides.cookie ? { cookie: overrides.cookie } : {}),
      ...(overrides.fingerprintHash ? { 'x-tg-fingerprint': overrides.fingerprintHash } : {}),
      ...(overrides.challengeToken ? { 'x-tg-challenge': overrides.challengeToken } : {}),
      'user-agent': 'vitest/1.0 (test)',
    },
    ip: '127.0.0.1',
    method: 'POST',
  } as unknown as import('express').Request
}

function makeSignupRes() {
  const cookies: string[] = []
  let _status = 200
  let _body: unknown = null
  const res = {
    append(name: string, value: string) {
      if (name === 'Set-Cookie') cookies.push(value)
      return res
    },
    status(code: number) {
      _status = code
      return res
    },
    json(body: unknown) {
      _body = body
      return res
    },
    getCookies: () => cookies,
    getStatus: () => _status,
    getBody: () => _body,
  }
  return res as unknown as import('express').Response & {
    getCookies: () => string[]
    getStatus: () => number
    getBody: () => unknown
  }
}

function makeSignupTg(db = createInMemoryDatabase(), mode: 'shadow' | 'enforce' = 'shadow') {
  const config = resolveConfig({
    hmacSecret: TEST_HMAC_SECRET,
    appId: MAGIC_APP_ID,
    mode,
  })
  const hasher = createHasher(TEST_HMAC_SECRET)
  return { tg: createTierguard({ config, db, creditPolicy: testCreditPolicy, hasher }), db }
}

describe('signupEvaluateMiddleware - device cookie', () => {
  it('(a) reads existing tg_device cookie and passes it as browserPayload.deviceCookie', async () => {
    const { tg } = makeSignupTg()
    const capture = {
      payload: null as { deviceCookie?: unknown; fingerprintHash?: unknown } | null,
    }
    const originalEval = tg.evaluate.bind(tg)
    tg.evaluate = async (input) => {
      capture.payload = (input.browserPayload as typeof capture.payload) ?? null
      return originalEval(input)
    }

    const deviceId = 'existing-device-abc123'
    const req = makeSignupReq({ cookie: `${DEVICE_COOKIE_NAME}=${deviceId}` })
    const res = makeSignupRes()
    let nextCalled = false
    const mw = signupEvaluateMiddleware({
      tg,
      appId: MAGIC_APP_ID,
      getExternalId: () => 'user-a',
    })
    await mw(req, res, () => {
      nextCalled = true
    })

    expect(nextCalled).toBe(true)
    expect(capture.payload?.deviceCookie).toBe(deviceId)
  })

  it('(b) mints a new ID when no cookie, uses it for scoring and sets it on the response', async () => {
    const { tg } = makeSignupTg()
    const capture = {
      payload: null as { deviceCookie?: unknown; fingerprintHash?: unknown } | null,
    }
    const originalEval = tg.evaluate.bind(tg)
    tg.evaluate = async (input) => {
      capture.payload = (input.browserPayload as typeof capture.payload) ?? null
      return originalEval(input)
    }

    const req = makeSignupReq() // no cookie
    const res = makeSignupRes()
    let nextCalled = false
    const mw = signupEvaluateMiddleware({
      tg,
      appId: MAGIC_APP_ID,
      getExternalId: () => 'user-b',
    })
    await mw(req, res, () => {
      nextCalled = true
    })

    expect(nextCalled).toBe(true)
    // A Set-Cookie header was appended
    const setCookies = res.getCookies()
    expect(setCookies.length).toBe(1)
    const match = /tg_device=([A-Za-z0-9_-]+)/.exec(setCookies[0]!)
    expect(match).toBeTruthy()
    const mintedId = match![1]!
    // The same ID was used for evaluation
    expect(capture.payload?.deviceCookie).toBe(mintedId)
  })

  it('(c) does not overwrite an existing cookie on the response', async () => {
    const { tg } = makeSignupTg()
    const deviceId = 'do-not-overwrite-me'
    const req = makeSignupReq({ cookie: `${DEVICE_COOKIE_NAME}=${deviceId}` })
    const res = makeSignupRes()

    const mw = signupEvaluateMiddleware({
      tg,
      appId: MAGIC_APP_ID,
      getExternalId: () => 'user-c',
    })
    await mw(req, res, () => {})

    expect(res.getCookies()).toHaveLength(0)
  })

  it('(d) passes x-tg-fingerprint through as browserPayload.fingerprintHash', async () => {
    const { tg } = makeSignupTg()
    const capture = {
      payload: null as { deviceCookie?: unknown; fingerprintHash?: unknown } | null,
    }
    const originalEval = tg.evaluate.bind(tg)
    tg.evaluate = async (input) => {
      capture.payload = (input.browserPayload as typeof capture.payload) ?? null
      return originalEval(input)
    }

    const req = makeSignupReq({ fingerprintHash: 'fp-hash-xyz' })
    const mw = signupEvaluateMiddleware({
      tg,
      appId: MAGIC_APP_ID,
      getExternalId: () => 'user-d',
    })
    await mw(req, makeSignupRes(), () => {})

    expect(capture.payload?.fingerprintHash).toBe('fp-hash-xyz')
  })

  it('(e) one browser and IP, five sign-ups: 2nd reduced, 3rd and 4th step_up, 5th held', async () => {
    const { tg } = makeSignupTg(createInMemoryDatabase(), 'enforce')
    let cookie: string | undefined // the browser starts with no tg_device cookie
    const outcomes: Array<{ tier?: string; nextCalled: boolean; status: number }> = []

    for (let i = 1; i <= 5; i++) {
      const mw = signupEvaluateMiddleware({
        tg,
        appId: MAGIC_APP_ID,
        mode: 'enforce',
        getExternalId: () => `farm-${i}`,
        getEmail: () => `farm.person${i}@tg.test`,
      })
      const req = makeSignupReq(cookie ? { cookie } : {})
      const res = makeSignupRes()
      let nextCalled = false
      await mw(req, res, () => {
        nextCalled = true
      })
      // The browser keeps whatever cookie the first response set.
      const set = res.getCookies()[0]
      if (!cookie && set) cookie = set.split(';')[0]
      outcomes.push({
        tier: (req as EvaluatedRequest).tgDecision?.tier,
        nextCalled,
        status: res.getStatus(),
      })
    }

    // Same browser and same IP: the 2nd account gets reduced credits from the shared
    // network and browser clues; the browser floor starts at the 3rd.
    expect(outcomes.map((o) => o.tier)).toEqual([
      'allow',
      'allow_reduced',
      'step_up',
      'step_up',
      'hold',
    ])
    // step_up continues so the app can ask for an OTP; hold is refused.
    expect(outcomes.map((o) => o.nextCalled)).toEqual([true, true, true, true, false])
    expect(outcomes[4]?.status).toBe(403)
  })
})

// ---------------------------------------------------------------------------
// createExpressAdapter tests
// ---------------------------------------------------------------------------

describe('createExpressAdapter', () => {
  it('buildContext extracts ip from request', async () => {
    const adapter = createExpressAdapter(makeTestGuard(), { appId: MAGIC_APP_ID })
    const ctx = await adapter.buildContext({
      ip: '10.0.0.1',
      headers: { 'user-agent': 'TestAgent' },
    })
    expect(ctx.ipAddress).toBe('10.0.0.1')
    expect(ctx.userAgent).toBe('TestAgent')
  })

  it('buildContext handles empty object', async () => {
    const adapter = createExpressAdapter(makeTestGuard(), { appId: MAGIC_APP_ID })
    const ctx = await adapter.buildContext({})
    expect(typeof ctx.accountId).toBe('string')
  })
})
