import { createFreemiumGuard } from '@freemium-guard/core'
import type { CreditPolicyEngine, GrantPlan, GrantPlanInput } from '@freemium-guard/shared'
import { createHasher, resolveConfig } from '@freemium-guard/shared'
import {
  adapterTestSuite,
  createInMemoryDatabase,
  MAGIC_APP_ID,
  TEST_HMAC_SECRET,
} from '@freemium-guard/shared/testing'
import { Webhook } from 'svix'
import { describe, expect, it } from 'vitest'
import { createClerkAdapter } from './index.js'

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
  return createFreemiumGuard({ config, db, creditPolicy: testCreditPolicy, hasher })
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
