import { createFreemiumGuard } from '@freemium-guard/core'
import type { CreditPolicyEngine, GrantPlan, GrantPlanInput } from '@freemium-guard/shared'
import { createHasher, resolveConfig } from '@freemium-guard/shared'
import {
  adapterTestSuite,
  createInMemoryDatabase,
  MAGIC_APP_ID,
  TEST_HMAC_SECRET,
} from '@freemium-guard/shared/testing'
import { beforeEach, describe, expect, it } from 'vitest'
import { createExpressAdapter, guardMiddleware } from './index.js'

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
  return createFreemiumGuard({ config, db, creditPolicy: testCreditPolicy, hasher })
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
      const fg = createFreemiumGuard({ config, db, creditPolicy: testCreditPolicy, hasher })

      // Evaluate to create account and grant
      await fg.evaluate({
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
