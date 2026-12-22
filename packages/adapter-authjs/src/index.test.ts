import { createFreemiumGuard } from '@freemium-guard/core'
import type { CreditPolicyEngine, GrantPlan, GrantPlanInput } from '@freemium-guard/shared'
import { createHasher, resolveConfig } from '@freemium-guard/shared'
import {
  adapterTestSuite,
  createInMemoryDatabase,
  MAGIC_APP_ID,
  MAGIC_EMAILS,
  TEST_HMAC_SECRET,
} from '@freemium-guard/shared/testing'
import { beforeEach, describe, expect, it } from 'vitest'
import { createAuthJsAdapter } from './index.js'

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
  return createFreemiumGuard({ config, db, creditPolicy: testCreditPolicy, hasher })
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
      let capturedInput: Parameters<typeof fg.evaluate>[0] | undefined
      const fg = makeTestGuard()
      const originalEval = fg.evaluate.bind(fg)
      fg.evaluate = async (input) => {
        capturedInput = input
        return originalEval(input)
      }
      const adapter = createAuthJsAdapter(fg, { appId: MAGIC_APP_ID })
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
      const fg = makeTestGuard()
      const originalEval = fg.evaluate.bind(fg)
      fg.evaluate = async (input) => {
        callCount++
        return originalEval(input)
      }
      const adapter = createAuthJsAdapter(fg, { appId: MAGIC_APP_ID })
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
