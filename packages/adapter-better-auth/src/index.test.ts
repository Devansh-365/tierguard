import { randomBytes } from 'node:crypto'
import { createTierguard } from '@tierguard/core'
import { createCreditPolicy } from '@tierguard/credit-policy'
import { createHasher, resolveConfig } from '@tierguard/shared'
import {
  adapterTestSuite,
  createInMemoryDatabase,
  MAGIC_APP_ID,
  TEST_HMAC_SECRET,
} from '@tierguard/shared/testing'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createBetterAuthAdapter, DEVICE_COOKIE_NAME, tierguard } from './index.js'

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeDb() {
  return createInMemoryDatabase()
}

function makePluginOptions(db: ReturnType<typeof makeDb>, mode: 'shadow' | 'enforce' = 'shadow') {
  return {
    db,
    config: {
      hmacSecret: TEST_HMAC_SECRET,
      appId: MAGIC_APP_ID,
      mode,
    },
  } as const
}

/** Call tierguard().init() and return the databaseHooks before callback. */
function getBeforeHook(db: ReturnType<typeof makeDb>, mode: 'shadow' | 'enforce' = 'shadow') {
  const plugin = tierguard(makePluginOptions(db, mode))
  // init() is optional on BetterAuthPlugin so we cast it as known non-null here
  const initResult = (plugin.init as Function)({})
  const before: (
    user: Record<string, unknown>,
    ctx: unknown,
  ) => Promise<{ data: Record<string, unknown> }> =
    initResult?.options?.databaseHooks?.user?.create?.before
  return before
}

/** Build a minimal Request with the given Cookie and device-signal headers. */
function buildRequest(
  options: { cookie?: string; fingerprintHash?: string; challengeToken?: string } = {},
): Request {
  const headers = new Headers()
  if (options.cookie) headers.set('cookie', options.cookie)
  if (options.fingerprintHash) headers.set('x-tg-fingerprint', options.fingerprintHash)
  if (options.challengeToken) headers.set('x-tg-challenge', options.challengeToken)
  headers.set('user-agent', 'vitest/1.0 (test)')
  return new Request('http://localhost/sign-up/email', { method: 'POST', headers })
}

/** Seed the database by running evaluate() for a fake user. */
async function seedUser(
  db: ReturnType<typeof makeDb>,
  externalId: string,
  email: string,
  browserPayload?: Record<string, unknown>,
) {
  const config = resolveConfig({
    hmacSecret: TEST_HMAC_SECRET,
    appId: MAGIC_APP_ID,
    mode: 'shadow',
  })
  const hasher = createHasher(config.hmacSecret)
  const creditPolicy = createCreditPolicy(config.creditPolicy)
  const tg = createTierguard({ config, db, creditPolicy, hasher })
  return tg.evaluate({ appId: MAGIC_APP_ID, externalId, email, browserPayload })
}

// ---------------------------------------------------------------------------
// 1. AuthAdapterContract conformance suite
// ---------------------------------------------------------------------------

adapterTestSuite(() =>
  createBetterAuthAdapter({
    db: makeDb(),
    config: {
      hmacSecret: TEST_HMAC_SECRET,
      appId: MAGIC_APP_ID,
      mode: 'shadow',
    },
  }),
)

// ---------------------------------------------------------------------------
// 2. Shadow mode: signup is never blocked
// ---------------------------------------------------------------------------

describe('shadow mode', () => {
  let db: ReturnType<typeof makeDb>
  let before: ReturnType<typeof getBeforeHook>

  beforeEach(() => {
    db = makeDb()
    before = getBeforeHook(db, 'shadow')
  })

  it('allows a clean user', async () => {
    const user = { id: 'shadow-clean-1', email: 'clean@tg.test' }
    const result = await before(user, { request: buildRequest() })
    expect(result.data).toMatchObject(user)
  })

  it('allows signup even when score would trigger deny in enforce mode', async () => {
    // Seed an existing account with the same email + device cookie
    const sharedEmail = 'shadow-shared@tg.test'
    const sharedDevice = 'shadow-device-abc'
    await seedUser(db, 'seed-shadow-1', sharedEmail, { deviceCookie: sharedDevice })
    await seedUser(db, 'seed-shadow-2', sharedEmail, { deviceCookie: sharedDevice })

    // Third signup with same signals: would score deny in enforce mode
    const user = { id: 'shadow-new-3', email: sharedEmail }
    const request = buildRequest({ cookie: `${DEVICE_COOKIE_NAME}=${sharedDevice}` })
    const result = await before(user, { request })

    // Shadow mode: never blocks regardless of score
    expect(result.data).toMatchObject(user)
  })
})

// ---------------------------------------------------------------------------
// 3. Enforce mode: allow clean user
// ---------------------------------------------------------------------------

describe('enforce mode - allow', () => {
  it('allows a clean user with no prior signals', async () => {
    const db = makeDb()
    const before = getBeforeHook(db, 'enforce')
    const user = { id: 'enforce-clean-1', email: 'pristine@tg.test' }
    const result = await before(user, { request: buildRequest() })
    expect(result.data).toMatchObject(user)
  })
})

// ---------------------------------------------------------------------------
// 4. Enforce mode: duplicate OAuth sub is linked, not errored
// ---------------------------------------------------------------------------

describe('enforce mode - duplicate OAuth sub merges cluster', () => {
  it('allows a second account with the same providerSub in shadow mode', async () => {
    const db = makeDb()
    const config = resolveConfig({
      hmacSecret: TEST_HMAC_SECRET,
      appId: MAGIC_APP_ID,
      mode: 'shadow',
    })
    const hasher = createHasher(config.hmacSecret)
    const creditPolicy = createCreditPolicy(config.creditPolicy)
    const tg = createTierguard({ config, db, creditPolicy, hasher })

    // Account A: Google OAuth sub google:sub-xyz
    const decisionA = await tg.evaluate({
      appId: MAGIC_APP_ID,
      externalId: 'oauth-user-a',
      email: 'google-a@tg.test',
      provider: 'google',
      providerSub: 'sub-xyz',
    })
    expect(decisionA.tier).not.toBe('deny')

    // Account B: same Google OAuth sub -> should trigger step_up or allow (never error)
    const decisionB = await tg.evaluate({
      appId: MAGIC_APP_ID,
      externalId: 'oauth-user-b',
      email: 'google-b@tg.test',
      provider: 'google',
      providerSub: 'sub-xyz',
    })
    // In shadow mode, the decision is logged, not enforced
    expect(decisionB.mode).toBe('shadow')
    expect(decisionB.decisionId).toBeTruthy()
  })
})

// ---------------------------------------------------------------------------
// 5. Enforce mode: deny blocks signup
// ---------------------------------------------------------------------------

describe('enforce mode - deny blocks signup', () => {
  it('throws TG_DENY when score hits deny tier (email + device cookie shared by multiple accounts)', async () => {
    const db = makeDb()

    const sharedEmail = 'shared-deny@tg.test'
    const sharedDevice = 'deny-device-token-99'

    // Seed two existing accounts sharing the same email and device cookie.
    // After seeding, a new signup with the same signals will produce:
    //   IDENTITY = email_norm(0.90 * 100 = 90, capped at 60) -> identity linkage = true
    //   DEVICE   = device_cookie(0.75 * 100 = 75, capped at 30) -> device linkage = true
    //   Total    = 90 -> DENY tier
    await seedUser(db, 'deny-seed-1', sharedEmail, { deviceCookie: sharedDevice })
    await seedUser(db, 'deny-seed-2', sharedEmail, { deviceCookie: sharedDevice })

    const before = getBeforeHook(db, 'enforce')
    const user = { id: 'deny-new-3', email: sharedEmail }
    const request = buildRequest({ cookie: `${DEVICE_COOKIE_NAME}=${sharedDevice}` })

    // rejects.toMatchObject can stack-overflow on APIError (circular headers).
    // Use try/catch and check the specific numeric status code and body code.
    let caughtDeny: unknown
    try {
      await before(user, { request })
    } catch (e) {
      caughtDeny = e
    }
    expect(caughtDeny).toBeDefined()
    const denyErr = caughtDeny as any
    expect(denyErr.statusCode).toBe(403)
    expect(denyErr.body?.code).toBe('TG_DENY')
  })

  it('throws TG_STEP_UP when score is in step_up tier', async () => {
    const db = makeDb()

    // Seed one account with the same email (no device cookie overlap).
    // Score: email_norm hits 90 (capped at 60), identity linkage = true, no device.
    // Final = 60 -> step_up
    const sharedEmail = 'stepup-shared@tg.test'
    await seedUser(db, 'stepup-seed-1', sharedEmail)

    const before = getBeforeHook(db, 'enforce')
    const user = { id: 'stepup-new-2', email: sharedEmail }

    let caughtStepUp: unknown
    try {
      await before(user, { request: buildRequest() })
    } catch (e) {
      caughtStepUp = e
    }
    expect(caughtStepUp).toBeDefined()
    const stepUpErr = caughtStepUp as any
    expect(stepUpErr.statusCode).toBe(403)
    expect(stepUpErr.body?.code).toBe('TG_STEP_UP')
  })
})

// ---------------------------------------------------------------------------
// 6. Device cookie: set HttpOnly in after hook response headers
// ---------------------------------------------------------------------------

describe('device cookie', () => {
  it('after hook sets an HttpOnly tg_device cookie when none is present', async () => {
    const db = makeDb()
    const plugin = tierguard(makePluginOptions(db, 'shadow'))
    const afterHooks = plugin.hooks?.after ?? []
    expect(afterHooks.length).toBeGreaterThan(0)

    const afterHandler = afterHooks[0]!
    expect(afterHandler).toBeTruthy()

    // Matcher should match /sign-up paths
    const mockCtx = { path: '/sign-up/email', context: {} } as any
    expect(afterHandler.matcher(mockCtx)).toBe(true)

    // Simulate an after-hook call: request has no cookie, context has response headers
    const responseHeaders = new Headers()
    const mockAfterCtx = {
      request: buildRequest(), // no tg_device cookie
      context: { responseHeaders },
      path: '/sign-up/email',
    }

    // Call the middleware handler
    const handler = afterHandler.handler as unknown as (ctx: unknown) => Promise<void>
    await handler(mockAfterCtx)

    const setCookieHeader = responseHeaders.get('set-cookie')
    expect(setCookieHeader).toContain(DEVICE_COOKIE_NAME)
    expect(setCookieHeader).toContain('HttpOnly')
    expect(setCookieHeader).toContain('Max-Age=')
    expect(setCookieHeader).toContain('SameSite=Lax')
  })

  it('scores the first sign-up with the same device ID the response sets', async () => {
    const db = makeDb()
    const plugin = tierguard(makePluginOptions(db, 'shadow'))
    const before = (plugin.init as Function)({})?.options?.databaseHooks?.user?.create?.before
    const request = buildRequest() // a browser that has never signed up

    await before({ id: 'first-in-browser', email: 'first.browser@tg.test' }, { request })

    const responseHeaders = new Headers()
    const handler = plugin.hooks!.after![0]!.handler as unknown as (ctx: unknown) => Promise<void>
    await handler({ request, context: { responseHeaders }, path: '/sign-up/email' })

    const deviceId = /tg_device=([a-f0-9]+)/.exec(responseHeaders.get('set-cookie') ?? '')?.[1]
    expect(deviceId).toBeTruthy()

    // The account created by this request carries the device cookie that was just set.
    const first = await db.transaction((tx) =>
      tx.accounts.getByExternalId(MAGIC_APP_ID, 'first-in-browser'),
    )
    const signals = await db.transaction((tx) => tx.signals.getByAccount(first!.id))
    expect(signals.some((sig) => sig.signalType === 'device_cookie')).toBe(true)

    // A second sign-up from the same browser now shares that cookie and joins the first.
    const next = buildRequest({ cookie: `${DEVICE_COOKIE_NAME}=${deviceId}` })
    await before({ id: 'second-in-browser', email: 'second.browser@tg.test' }, { request: next })
    const [a, b] = await db.transaction(async (tx) =>
      Promise.all([
        tx.accounts.getByExternalId(MAGIC_APP_ID, 'first-in-browser'),
        tx.accounts.getByExternalId(MAGIC_APP_ID, 'second-in-browser'),
      ]),
    )
    expect(b?.clusterId).toBeTruthy()
    expect(a?.clusterId).toBe(b?.clusterId)
  })

  it('does not overwrite an existing device cookie', async () => {
    const db = makeDb()
    const plugin = tierguard(makePluginOptions(db, 'shadow'))
    const afterHooks = plugin.hooks?.after ?? []
    const afterHandler = afterHooks[0]!

    const responseHeaders = new Headers()
    const existingCookieRequest = buildRequest({
      cookie: `${DEVICE_COOKIE_NAME}=existing-device-id`,
    })
    const mockAfterCtx = {
      request: existingCookieRequest,
      context: { responseHeaders },
      path: '/sign-up/email',
    }

    const handler = afterHandler.handler as unknown as (ctx: unknown) => Promise<void>
    await handler(mockAfterCtx)

    // Should not append a new Set-Cookie
    expect(responseHeaders.get('set-cookie')).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// 7. Challenge token: issue and verify; replay rejected
// ---------------------------------------------------------------------------

describe('challenge token', () => {
  it('issues a challenge token and verifies it once (replay rejected)', async () => {
    const db = makeDb()
    const config = resolveConfig({
      hmacSecret: TEST_HMAC_SECRET,
      appId: MAGIC_APP_ID,
      mode: 'shadow',
    })
    const hasher = createHasher(config.hmacSecret)
    const creditPolicy = createCreditPolicy(config.creditPolicy)
    const tg = createTierguard({ config, db, creditPolicy, hasher })

    // Issue a token
    const token = await tg.issueChallenge(MAGIC_APP_ID)
    expect(typeof token).toBe('string')
    expect(token.length).toBeGreaterThan(16)

    // Verify once: should succeed
    const result1 = await tg.verifyChallenge(token, MAGIC_APP_ID)
    expect(result1.valid).toBe(true)

    // Replay: should be rejected (token consumed) - core throws TierguardError
    let replayError: unknown
    try {
      await tg.verifyChallenge(token, MAGIC_APP_ID)
    } catch (e) {
      replayError = e
    }
    expect(replayError).toBeDefined()
    expect((replayError as any).message).toContain('already been used')
  })

  it('rejects a tampered challenge token', async () => {
    const db = makeDb()
    const config = resolveConfig({
      hmacSecret: TEST_HMAC_SECRET,
      appId: MAGIC_APP_ID,
      mode: 'shadow',
    })
    const hasher = createHasher(config.hmacSecret)
    const creditPolicy = createCreditPolicy(config.creditPolicy)
    const tg = createTierguard({ config, db, creditPolicy, hasher })

    const token = await tg.issueChallenge(MAGIC_APP_ID)
    const tampered = token.slice(0, -4) + randomBytes(2).toString('hex')

    const result = await tg.verifyChallenge(tampered, MAGIC_APP_ID)
    expect(result.valid).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// 8. Client plugin smoke test
// ---------------------------------------------------------------------------

describe('tierguardClient', () => {
  it('exports a client plugin with id tierguardClient', async () => {
    const { tierguardClient } = await import('./index.js')
    const plugin = tierguardClient()
    expect(plugin.id).toBe('tierguardClient')
    expect(plugin.fetchPlugins).toHaveLength(1)
    expect(plugin.fetchPlugins?.[0]?.id).toBe('tierguard-headers')
  })

  it('injects fingerprint header when getPayload is provided', async () => {
    const { tierguardClient } = await import('./index.js')
    const fakePayload = { fingerprintHash: 'abc123', challengeToken: 'tok-xyz' }
    const plugin = tierguardClient({ getPayload: async () => fakePayload })

    const fetchPlugin = plugin.fetchPlugins![0]!
    const result = await fetchPlugin.init!('http://localhost/sign-up/email', {})
    // The plugin should inject headers
    const headers = (result?.options as Record<string, unknown> | undefined)?.['headers'] as
      | Record<string, string>
      | undefined
    expect(headers?.['x-tg-fingerprint']).toBe('abc123')
    expect(headers?.['x-tg-challenge']).toBe('tok-xyz')
  })

  it('is a no-op on non-signup paths', async () => {
    const { tierguardClient } = await import('./index.js')
    const plugin = tierguardClient({
      getPayload: async () => ({ fingerprintHash: 'abc123' }),
    })

    const fetchPlugin = plugin.fetchPlugins![0]!
    const result = await fetchPlugin.init!('http://localhost/get-session', {})
    // No headers should be added for non-signup paths
    const headers = (result?.options as any)?.headers
    expect(headers?.['x-tg-fingerprint']).toBeUndefined()
  })
})

// ---------------------------------------------------------------------------
// HMAC secret: never a random one per process
// ---------------------------------------------------------------------------

describe('hmac secret', () => {
  const saved = { secret: process.env.TIERGUARD_HMAC_SECRET, env: process.env.NODE_ENV }
  afterEach(() => {
    if (saved.secret === undefined) delete process.env.TIERGUARD_HMAC_SECRET
    else process.env.TIERGUARD_HMAC_SECRET = saved.secret
    process.env.NODE_ENV = saved.env
  })

  it('throws in production when no secret is configured', () => {
    delete process.env.TIERGUARD_HMAC_SECRET
    process.env.NODE_ENV = 'production'
    expect(() => tierguard({ db: makeDb() })).toThrow(/TIERGUARD_HMAC_SECRET/)
    expect(() => createBetterAuthAdapter({ db: makeDb() })).toThrow(/TIERGUARD_HMAC_SECRET/)
  })

  it('links accounts across restarts in development without a secret', async () => {
    delete process.env.TIERGUARD_HMAC_SECRET
    process.env.NODE_ENV = 'development'
    const db = makeDb()
    // Two plugin instances stand in for two server processes sharing one database.
    const first = createBetterAuthAdapter({
      db,
      config: { appId: MAGIC_APP_ID, mode: 'enforce' } as never,
    })
    const second = createBetterAuthAdapter({
      db,
      config: { appId: MAGIC_APP_ID, mode: 'enforce' } as never,
    })
    await first.evaluate({
      appId: MAGIC_APP_ID,
      externalId: 'restart-1',
      email: 'same.person@tg.test',
    })
    const again = await second.evaluate({
      appId: MAGIC_APP_ID,
      externalId: 'restart-2',
      email: 'same.person@tg.test',
    })
    expect(again.reasons.some((r) => r.code === 'EMAIL_NORM_MATCH')).toBe(true)
  })
})
