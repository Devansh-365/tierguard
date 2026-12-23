import { createHmac } from 'node:crypto'
import { createTierguard } from '@tierguard/core'
import type { CreditPolicyEngine, GrantPlan, GrantPlanInput } from '@tierguard/shared'
import { createHasher, resolveConfig } from '@tierguard/shared'
import {
  adapterTestSuite,
  createInMemoryDatabase,
  MAGIC_APP_ID,
  TEST_HMAC_SECRET,
} from '@tierguard/shared/testing'
import { describe, expect, it } from 'vitest'
import {
  createSupabaseAdapter,
  DEVICE_COOKIE_NAME,
  readOrMintDeviceCookie,
  verifyStandardWebhookSignature,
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

// Test webhook secret in whsec_ format (base64-encoded 32 zero bytes)
const TEST_WEBHOOK_SECRET = `whsec_${'A'.repeat(44)}`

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

/** Generate a valid Standard Webhooks signature for testing. */
function signWebhook(
  body: string,
  secret: string,
): {
  'webhook-id': string
  'webhook-timestamp': string
  'webhook-signature': string
} {
  const id = 'msg_test_001'
  const timestamp = Math.floor(Date.now() / 1000).toString()
  const rawSecret = Buffer.from(secret.startsWith('whsec_') ? secret.slice(6) : secret, 'base64')
  const prefix = `${id}.${timestamp}.`
  const mac = createHmac('sha256', rawSecret).update(prefix).update(body).digest('base64')
  return {
    'webhook-id': id,
    'webhook-timestamp': timestamp,
    'webhook-signature': `v1,${mac}`,
  }
}

function makeRequest(body: string, headers: Record<string, string>): Request {
  return new Request('https://example.com/webhook', {
    method: 'POST',
    body,
    headers,
  })
}

// AuthAdapterContract conformance suite
adapterTestSuite(() =>
  createSupabaseAdapter(makeTestGuard(), {
    appId: MAGIC_APP_ID,
    mode: 'shadow',
    webhookSecret: TEST_WEBHOOK_SECRET,
  }),
)

describe('verifyStandardWebhookSignature', () => {
  it('returns true for a valid signature', () => {
    const body = JSON.stringify({ test: 1 })
    const {
      'webhook-id': id,
      'webhook-timestamp': ts,
      'webhook-signature': sig,
    } = signWebhook(body, TEST_WEBHOOK_SECRET)
    expect(verifyStandardWebhookSignature(body, id, ts, sig, TEST_WEBHOOK_SECRET)).toBe(true)
  })

  it('returns false for a tampered body', () => {
    const body = JSON.stringify({ test: 1 })
    const {
      'webhook-id': id,
      'webhook-timestamp': ts,
      'webhook-signature': sig,
    } = signWebhook(body, TEST_WEBHOOK_SECRET)
    expect(
      verifyStandardWebhookSignature(JSON.stringify({ test: 2 }), id, ts, sig, TEST_WEBHOOK_SECRET),
    ).toBe(false)
  })

  it('returns false for an invalid signature string', () => {
    const body = JSON.stringify({ test: 1 })
    const { 'webhook-id': id, 'webhook-timestamp': ts } = signWebhook(body, TEST_WEBHOOK_SECRET)
    expect(
      verifyStandardWebhookSignature(body, id, ts, 'v1,invalidsig==', TEST_WEBHOOK_SECRET),
    ).toBe(false)
  })

  it('returns false when headers are empty', () => {
    expect(verifyStandardWebhookSignature('body', '', '', '', TEST_WEBHOOK_SECRET)).toBe(false)
  })
})

describe('createSupabaseAdapter handler', () => {
  it('rejects requests with invalid signature (401)', async () => {
    const adapter = createSupabaseAdapter(makeTestGuard(), {
      appId: MAGIC_APP_ID,
      mode: 'enforce',
      webhookSecret: TEST_WEBHOOK_SECRET,
    })
    const body = JSON.stringify({ type: 'INSERT', record: { id: 'u1', email: 'a@test.com' } })
    const req = makeRequest(body, {
      'webhook-id': 'bad-id',
      'webhook-timestamp': '12345',
      'webhook-signature': 'v1,badsig==',
      'content-type': 'application/json',
    })
    const res = await adapter.handler(req)
    expect(res.status).toBe(401)
    const json = (await res.json()) as { error: string }
    expect(json.error).toBe('invalid_signature')
  })

  it('returns 400 for malformed JSON', async () => {
    const adapter = createSupabaseAdapter(makeTestGuard(), {
      appId: MAGIC_APP_ID,
      mode: 'shadow',
      webhookSecret: TEST_WEBHOOK_SECRET,
    })
    const body = 'not-json'
    const signed = signWebhook(body, TEST_WEBHOOK_SECRET)
    const req = makeRequest(body, { ...signed, 'content-type': 'application/json' })
    const res = await adapter.handler(req)
    expect(res.status).toBe(400)
  })

  it('returns 200 for valid user creation webhook in shadow mode', async () => {
    const adapter = createSupabaseAdapter(makeTestGuard(), {
      appId: MAGIC_APP_ID,
      mode: 'shadow',
      webhookSecret: TEST_WEBHOOK_SECRET,
    })
    const body = JSON.stringify({
      type: 'INSERT',
      table: 'users',
      schema: 'auth',
      record: { id: 'user-supa-1', email: 'user@test.com' },
    })
    const signed = signWebhook(body, TEST_WEBHOOK_SECRET)
    const req = makeRequest(body, { ...signed, 'content-type': 'application/json' })
    const res = await adapter.handler(req)
    expect(res.status).toBe(200)
    const json = (await res.json()) as { received: boolean }
    expect(json.received).toBe(true)
  })

  it('returns 200 for events without user record', async () => {
    const adapter = createSupabaseAdapter(makeTestGuard(), {
      appId: MAGIC_APP_ID,
      mode: 'enforce',
      webhookSecret: TEST_WEBHOOK_SECRET,
    })
    const body = JSON.stringify({ type: 'other' })
    const signed = signWebhook(body, TEST_WEBHOOK_SECRET)
    const req = makeRequest(body, { ...signed, 'content-type': 'application/json' })
    const res = await adapter.handler(req)
    expect(res.status).toBe(200)
  })
})

describe('createSupabaseAdapter buildContext', () => {
  it('extracts user id and email from record format', async () => {
    const adapter = createSupabaseAdapter(makeTestGuard(), {
      appId: MAGIC_APP_ID,
      mode: 'shadow',
      webhookSecret: TEST_WEBHOOK_SECRET,
    })
    const ctx = await adapter.buildContext({
      type: 'INSERT',
      record: { id: 'u-ctx', email: 'ctx@test.com' },
    })
    expect(ctx.accountId).toBe('u-ctx')
    expect(ctx.email).toBe('ctx@test.com')
  })

  it('handles empty object gracefully', async () => {
    const adapter = createSupabaseAdapter(makeTestGuard(), {
      appId: MAGIC_APP_ID,
      mode: 'shadow',
      webhookSecret: TEST_WEBHOOK_SECRET,
    })
    const ctx = await adapter.buildContext({})
    expect(typeof ctx.accountId).toBe('string')
  })
})

function makeTestGuardForDb(
  db: ReturnType<typeof createInMemoryDatabase>,
  mode: 'shadow' | 'enforce' = 'shadow',
) {
  const config = resolveConfig({
    hmacSecret: TEST_HMAC_SECRET,
    appId: MAGIC_APP_ID,
    mode,
  })
  const hasher = createHasher(TEST_HMAC_SECRET)
  return createTierguard({ config, db, creditPolicy: testCreditPolicy, hasher })
}

async function seedUserWithDevice(
  db: ReturnType<typeof createInMemoryDatabase>,
  externalId: string,
  deviceCookie: string,
) {
  const tg = makeTestGuardForDb(db)
  return tg.evaluate({
    appId: MAGIC_APP_ID,
    externalId,
    email: `${externalId}@tg.test`,
    browserPayload: { deviceCookie },
  })
}

function makeSupabaseUserPayloadWithDevice(userId: string, deviceId: string): string {
  return JSON.stringify({
    type: 'INSERT',
    table: 'users',
    schema: 'auth',
    record: {
      id: userId,
      email: `${userId}@tg.test`,
      user_metadata: { tg_device: deviceId },
    },
  })
}

describe('device cookie', () => {
  it('missing user_metadata.tg_device allows the user without error', async () => {
    const adapter = createSupabaseAdapter(makeTestGuard(), {
      appId: MAGIC_APP_ID,
      mode: 'shadow',
      webhookSecret: TEST_WEBHOOK_SECRET,
    })
    const body = JSON.stringify({
      type: 'INSERT',
      table: 'users',
      schema: 'auth',
      record: { id: 'dc-no-meta', email: 'dc-no-meta@tg.test' },
    })
    const signed = signWebhook(body, TEST_WEBHOOK_SECRET)
    const req = makeRequest(body, { ...signed, 'content-type': 'application/json' })
    const res = await adapter.handler(req)
    expect(res.status).toBe(200)
    const json = (await res.json()) as { received: boolean; tier: string }
    expect(json.received).toBe(true)
    expect(json.tier).toMatch(/^(allow|allow_reduced|step_up|hold|deny)$/)
  })

  it('malformed tg_device in user_metadata is ignored and user gets allow', async () => {
    const adapter = createSupabaseAdapter(makeTestGuard(), {
      appId: MAGIC_APP_ID,
      mode: 'shadow',
      webhookSecret: TEST_WEBHOOK_SECRET,
    })
    const body = JSON.stringify({
      type: 'INSERT',
      table: 'users',
      schema: 'auth',
      record: {
        id: 'dc-bad-meta',
        email: 'dc-bad-meta@tg.test',
        user_metadata: { tg_device: '!!!invalid!!!' },
      },
    })
    const signed = signWebhook(body, TEST_WEBHOOK_SECRET)
    const req = makeRequest(body, { ...signed, 'content-type': 'application/json' })
    const res = await adapter.handler(req)
    expect(res.status).toBe(200)
    const json = (await res.json()) as { received: boolean; tier: string }
    expect(json.tier).toBe('allow')
  })

  it('3 sign-ups sharing one device ID end with the third at step_up in enforce mode', async () => {
    const db = createInMemoryDatabase()
    const sharedDevice = 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4'

    await seedUserWithDevice(db, 'dc-supa-1', sharedDevice)
    await seedUserWithDevice(db, 'dc-supa-2', sharedDevice)

    // enforce mode: tg returns the real computed tier (shadow always returns 'allow')
    const tg = makeTestGuardForDb(db, 'enforce')
    const adapter = createSupabaseAdapter(tg, {
      appId: MAGIC_APP_ID,
      mode: 'enforce',
      webhookSecret: TEST_WEBHOOK_SECRET,
    })

    const body = makeSupabaseUserPayloadWithDevice('dc-supa-3', sharedDevice)
    const signed = signWebhook(body, TEST_WEBHOOK_SECRET)
    const req = makeRequest(body, { ...signed, 'content-type': 'application/json' })
    const res = await adapter.handler(req)
    // step_up: Supabase adapter only blocks deny/hold with 403; step_up returns 200
    expect(res.status).toBe(200)
    const json = (await res.json()) as { received: boolean; tier: string }
    expect(json.tier).toBe('step_up')
  })
})

describe('readOrMintDeviceCookie', () => {
  it('returns existing device ID when tg_device cookie is present', () => {
    const existingId = 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4'
    const { deviceId, setCookieHeader } = readOrMintDeviceCookie(
      `${DEVICE_COOKIE_NAME}=${existingId}`,
    )
    expect(deviceId).toBe(existingId)
    expect(setCookieHeader).toBeNull()
  })

  it('mints a fresh ID and returns a Set-Cookie header when cookie is absent', () => {
    const { deviceId, setCookieHeader } = readOrMintDeviceCookie(null)
    expect(deviceId).toMatch(/^[a-f0-9]{32}$/)
    expect(setCookieHeader).toContain(`${DEVICE_COOKIE_NAME}=`)
    expect(setCookieHeader).toContain('HttpOnly')
  })

  it('mints a fresh ID when the cookie value is malformed', () => {
    const { deviceId, setCookieHeader } = readOrMintDeviceCookie(`${DEVICE_COOKIE_NAME}=!!!bad!!!`)
    expect(deviceId).toMatch(/^[a-f0-9]{32}$/)
    expect(setCookieHeader).not.toBeNull()
  })
})
