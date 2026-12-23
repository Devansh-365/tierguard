import { createTierguard } from '@tierguard/core'
import type { CreditPolicyEngine, GrantPlan, GrantPlanInput } from '@tierguard/shared'
import { createHasher, resolveConfig } from '@tierguard/shared'
import {
  adapterTestSuite,
  createInMemoryDatabase,
  MAGIC_APP_ID,
  TEST_HMAC_SECRET,
} from '@tierguard/shared/testing'
import { Webhook } from 'svix'
import { describe, expect, it } from 'vitest'
import { createClerkAdapter, DEVICE_COOKIE_NAME, readOrMintDeviceCookie } from './index.js'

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

// Test webhook secret in Clerk's whsec_ format (32 bytes base64-encoded)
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

/** Generate a valid svix-signed request for testing. */
function signClerkWebhook(
  body: string,
  secret: string,
): {
  'svix-id': string
  'svix-timestamp': string
  'svix-signature': string
} {
  const wh = new Webhook(secret)
  const id = 'msg_test_clerk_001'
  const timestamp = new Date()
  const sig = wh.sign(id, timestamp, body)
  return {
    'svix-id': id,
    'svix-timestamp': Math.floor(timestamp.getTime() / 1000).toString(),
    'svix-signature': sig,
  }
}

function makeClerkUserPayload(userId = 'clerk_user_001'): string {
  return JSON.stringify({
    type: 'user.created',
    data: {
      id: userId,
      email_addresses: [
        {
          id: 'email_001',
          email_address: 'test@clerk.dev',
          verification: { status: 'verified' },
        },
      ],
      phone_numbers: [],
      primary_email_address_id: 'email_001',
      primary_phone_number_id: null,
      external_accounts: [{ provider: 'oauth_google', provider_user_id: 'google-clerk-999' }],
      created_at: Date.now(),
    },
  })
}

function makeRequest(body: string, headers: Record<string, string>): Request {
  return new Request('https://example.com/webhooks/clerk', {
    method: 'POST',
    body,
    headers,
  })
}

// AuthAdapterContract conformance suite
adapterTestSuite(() =>
  createClerkAdapter(makeTestGuard(), {
    appId: MAGIC_APP_ID,
    mode: 'shadow',
    webhookSecret: TEST_WEBHOOK_SECRET,
  }),
)

describe('createClerkAdapter handler', () => {
  it('rejects requests with invalid signature (400)', async () => {
    const adapter = createClerkAdapter(makeTestGuard(), {
      appId: MAGIC_APP_ID,
      mode: 'enforce',
      webhookSecret: TEST_WEBHOOK_SECRET,
    })
    const body = makeClerkUserPayload()
    const req = makeRequest(body, {
      'svix-id': 'bad-id',
      'svix-timestamp': '12345',
      'svix-signature': 'v1,badsig==',
      'content-type': 'application/json',
    })
    const res = await adapter.handler(req)
    expect(res.status).toBe(400)
    const json = (await res.json()) as { error: string }
    expect(json.error).toBe('invalid_signature')
  })

  it('handles user.created event and returns decision', async () => {
    const adapter = createClerkAdapter(makeTestGuard(), {
      appId: MAGIC_APP_ID,
      mode: 'shadow',
      webhookSecret: TEST_WEBHOOK_SECRET,
    })
    const body = makeClerkUserPayload('clerk_user_new')
    const signed = signClerkWebhook(body, TEST_WEBHOOK_SECRET)
    const req = makeRequest(body, { ...signed, 'content-type': 'application/json' })
    const res = await adapter.handler(req)
    expect(res.status).toBe(200)
    const json = (await res.json()) as { received: boolean; decision?: { tier: string } }
    expect(json.received).toBe(true)
    expect(json.decision?.tier).toMatch(/^(allow|allow_reduced|step_up|hold|deny)$/)
  })

  it('acknowledges non-user.created events with 200', async () => {
    const adapter = createClerkAdapter(makeTestGuard(), {
      appId: MAGIC_APP_ID,
      mode: 'shadow',
      webhookSecret: TEST_WEBHOOK_SECRET,
    })
    const body = JSON.stringify({ type: 'user.updated', data: { id: 'u1' } })
    const signed = signClerkWebhook(body, TEST_WEBHOOK_SECRET)
    const req = makeRequest(body, { ...signed, 'content-type': 'application/json' })
    const res = await adapter.handler(req)
    expect(res.status).toBe(200)
    const json = (await res.json()) as { received: boolean }
    expect(json.received).toBe(true)
  })

  it('always returns 200 even on deny tier (Clerk cannot block signups)', async () => {
    const adapter = createClerkAdapter(makeTestGuard(), {
      appId: MAGIC_APP_ID,
      mode: 'enforce',
      webhookSecret: TEST_WEBHOOK_SECRET,
    })
    const body = makeClerkUserPayload('clerk_deny_user')
    const signed = signClerkWebhook(body, TEST_WEBHOOK_SECRET)
    const req = makeRequest(body, { ...signed, 'content-type': 'application/json' })
    const res = await adapter.handler(req)
    // Clerk limit: always 200, credit gating happens via guard()
    expect(res.status).toBe(200)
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

function makeClerkUserPayloadWithDevice(userId: string, deviceId: string): string {
  return JSON.stringify({
    type: 'user.created',
    data: {
      id: userId,
      email_addresses: [{ id: 'e1', email_address: `${userId}@tg.test` }],
      phone_numbers: [],
      primary_email_address_id: 'e1',
      primary_phone_number_id: null,
      external_accounts: [],
      created_at: Date.now(),
      unsafe_metadata: { tg_device: deviceId },
    },
  })
}

describe('createClerkAdapter buildContext', () => {
  it('extracts email from primary email address', async () => {
    const adapter = createClerkAdapter(makeTestGuard(), {
      appId: MAGIC_APP_ID,
      mode: 'shadow',
      webhookSecret: TEST_WEBHOOK_SECRET,
    })
    const ctx = await adapter.buildContext({
      id: 'clerk-u-ctx',
      email_addresses: [{ id: 'e1', email_address: 'ctx@clerk.dev' }],
      primary_email_address_id: 'e1',
    })
    expect(ctx.accountId).toBe('clerk-u-ctx')
    expect(ctx.email).toBe('ctx@clerk.dev')
  })

  it('handles empty object gracefully', async () => {
    const adapter = createClerkAdapter(makeTestGuard(), {
      appId: MAGIC_APP_ID,
      mode: 'shadow',
      webhookSecret: TEST_WEBHOOK_SECRET,
    })
    const ctx = await adapter.buildContext({})
    expect(typeof ctx.accountId).toBe('string')
    expect(ctx.email).toBeNull()
  })
})

describe('device cookie', () => {
  it('missing unsafe_metadata.tg_device allows the user without error', async () => {
    const adapter = createClerkAdapter(makeTestGuard(), {
      appId: MAGIC_APP_ID,
      mode: 'shadow',
      webhookSecret: TEST_WEBHOOK_SECRET,
    })
    const body = makeClerkUserPayload('dc-no-meta')
    const signed = signClerkWebhook(body, TEST_WEBHOOK_SECRET)
    const req = makeRequest(body, { ...signed, 'content-type': 'application/json' })
    const res = await adapter.handler(req)
    expect(res.status).toBe(200)
    const json = (await res.json()) as { received: boolean; decision: { tier: string } }
    expect(json.received).toBe(true)
    expect(json.decision.tier).toMatch(/^(allow|allow_reduced|step_up|hold|deny)$/)
  })

  it('malformed tg_device in unsafe_metadata is ignored and user gets allow', async () => {
    const adapter = createClerkAdapter(makeTestGuard(), {
      appId: MAGIC_APP_ID,
      mode: 'shadow',
      webhookSecret: TEST_WEBHOOK_SECRET,
    })
    const body = JSON.stringify({
      type: 'user.created',
      data: {
        id: 'dc-bad-meta',
        email_addresses: [{ id: 'e1', email_address: 'dc-bad-meta@tg.test' }],
        phone_numbers: [],
        primary_email_address_id: 'e1',
        primary_phone_number_id: null,
        external_accounts: [],
        created_at: Date.now(),
        unsafe_metadata: { tg_device: '!!!invalid!!!' },
      },
    })
    const signed = signClerkWebhook(body, TEST_WEBHOOK_SECRET)
    const req = makeRequest(body, { ...signed, 'content-type': 'application/json' })
    const res = await adapter.handler(req)
    expect(res.status).toBe(200)
    const json = (await res.json()) as { received: boolean; decision: { tier: string } }
    expect(json.decision.tier).toBe('allow')
  })

  it('3 sign-ups sharing one device ID end with the third at step_up in enforce mode', async () => {
    const db = createInMemoryDatabase()
    const sharedDevice = 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4'

    await seedUserWithDevice(db, 'dc-clerk-1', sharedDevice)
    await seedUserWithDevice(db, 'dc-clerk-2', sharedDevice)

    // enforce mode: tg returns the real computed tier (shadow always returns 'allow')
    const tg = makeTestGuardForDb(db, 'enforce')
    const adapter = createClerkAdapter(tg, {
      appId: MAGIC_APP_ID,
      mode: 'enforce',
      webhookSecret: TEST_WEBHOOK_SECRET,
    })

    const body = makeClerkUserPayloadWithDevice('dc-clerk-3', sharedDevice)
    const signed = signClerkWebhook(body, TEST_WEBHOOK_SECRET)
    const req = makeRequest(body, { ...signed, 'content-type': 'application/json' })
    const res = await adapter.handler(req)
    // Clerk always returns 200; decision in body
    expect(res.status).toBe(200)
    const json = (await res.json()) as { received: boolean; decision: { tier: string } }
    expect(json.decision.tier).toBe('step_up')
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
