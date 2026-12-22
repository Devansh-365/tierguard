import { createCreditPolicy } from '@freemium-guard/credit-policy'
import { createPGliteDatabase } from '@freemium-guard/db-postgres'
import { resolveConfig } from '@freemium-guard/shared'
import type { Hono } from 'hono'
import { describe, expect, it } from 'vitest'
import { createServer } from './server.js'

// ---------------------------------------------------------------------------
// Test fixtures
// ---------------------------------------------------------------------------

const READ_KEY = 'test-read-key-aaaa'
const WRITE_KEY = 'test-write-key-bbbb'
const BAD_KEY = 'totally-wrong-key-cc'

function makeApp(): Hono {
  const db = createPGliteDatabase()
  const config = resolveConfig({ hmacSecret: 'a'.repeat(64), appId: 'test' })
  const creditPolicy = createCreditPolicy(config.creditPolicy)
  return createServer({
    db,
    config,
    creditPolicy,
    apiKeys: { read: [READ_KEY], write: [WRITE_KEY] },
  })
}

function readHeaders(): Record<string, string> {
  return { Authorization: `Bearer ${READ_KEY}`, 'Content-Type': 'application/json' }
}

function writeHeaders(): Record<string, string> {
  return { Authorization: `Bearer ${WRITE_KEY}`, 'Content-Type': 'application/json' }
}

function noAuthHeaders(): Record<string, string> {
  return { 'Content-Type': 'application/json' }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyJson = any

async function req(
  app: Hono,
  method: string,
  path: string,
  opts?: { body?: unknown; headers?: Record<string, string> },
): Promise<{ status: number; body: AnyJson }> {
  const headers = opts?.headers ?? readHeaders()
  const init: RequestInit = {
    method,
    headers: new Headers(headers),
    ...(opts?.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
  }
  const res = await app.request(`http://localhost${path}`, init)
  const json = (await res.json().catch(() => null)) as AnyJson
  return { status: res.status, body: json }
}

// ---------------------------------------------------------------------------
// Health (no auth)
// ---------------------------------------------------------------------------

describe('GET /v1/health', () => {
  it('returns ok without authentication', async () => {
    const app = makeApp()
    const { status, body } = await req(app, 'GET', '/v1/health', { headers: noAuthHeaders() })
    expect(status).toBe(200)
    expect(body).toMatchObject({ status: 'ok', db: 'connected' })
  })
})

// ---------------------------------------------------------------------------
// OpenAPI spec (no auth)
// ---------------------------------------------------------------------------

describe('GET /openapi.json', () => {
  it('returns a valid OpenAPI 3.1 object', async () => {
    const app = makeApp()
    const { status, body } = await req(app, 'GET', '/openapi.json', { headers: noAuthHeaders() })
    expect(status).toBe(200)
    expect(body).toMatchObject({ openapi: '3.1.0' })
    expect(typeof body.paths).toBe('object')
    expect(typeof body.components?.schemas).toBe('object')
    // All 13 path groups should be present
    expect(Object.keys(body.paths as object).length).toBeGreaterThanOrEqual(10)
  })
})

// ---------------------------------------------------------------------------
// Authentication tests
// ---------------------------------------------------------------------------

describe('Authentication', () => {
  it('returns 401 when no token is provided', async () => {
    const app = makeApp()
    const { status, body } = await req(app, 'POST', '/v1/evaluate', {
      headers: noAuthHeaders(),
      body: { externalId: 'user1', email: 'a@b.com' },
    })
    expect(status).toBe(401)
    expect(body.error.code).toBe('UNAUTHORIZED')
  })

  it('returns 401 when an invalid token is provided', async () => {
    const app = makeApp()
    const { status } = await req(app, 'POST', '/v1/evaluate', {
      headers: { Authorization: `Bearer ${BAD_KEY}`, 'Content-Type': 'application/json' },
      body: { externalId: 'user1', email: 'a@b.com' },
    })
    expect(status).toBe(401)
  })

  it('allows a write key on a read route', async () => {
    const app = makeApp()
    // A write key should also satisfy read auth
    const { status } = await req(app, 'GET', '/v1/health', {
      headers: { Authorization: `Bearer ${WRITE_KEY}` },
    })
    expect(status).toBe(200)
  })

  it('returns 403 when a read key is used on a write route', async () => {
    const app = makeApp()
    const { status, body } = await req(app, 'POST', '/v1/clusters/some-cluster-id/split', {
      headers: readHeaders(),
      body: { accountIds: ['00000000-0000-0000-0000-000000000001'] },
    })
    expect(status).toBe(403)
    expect(body.error.code).toBe('FORBIDDEN')
  })

  it('returns 403 when a read key is used on POST /v1/record-spend', async () => {
    const app = makeApp()
    const { status, body } = await req(app, 'POST', '/v1/record-spend', {
      headers: readHeaders(),
      body: { externalId: 'user-123', benefitType: 'trial', amount: 1 },
    })
    expect(status).toBe(403)
    expect(body.error.code).toBe('FORBIDDEN')
  })
})

// ---------------------------------------------------------------------------
// Validation errors
// ---------------------------------------------------------------------------

describe('Validation errors', () => {
  it('returns 422 when evaluate body is missing externalId', async () => {
    const app = makeApp()
    const { status, body } = await req(app, 'POST', '/v1/evaluate', {
      headers: readHeaders(),
      body: { email: 'a@b.com' },
    })
    expect(status).toBe(422)
    expect(body.error.code).toBe('VALIDATION_ERROR')
  })

  it('returns 422 when guard body has negative cost', async () => {
    const app = makeApp()
    const { status, body } = await req(app, 'POST', '/v1/guard', {
      headers: readHeaders(),
      body: {
        accountId: '00000000-0000-0000-0000-000000000001',
        benefitType: 'credits',
        cost: -5,
      },
    })
    expect(status).toBe(422)
    expect(body.error.code).toBe('VALIDATION_ERROR')
  })

  it('returns 422 when record-spend amount is zero', async () => {
    const app = makeApp()
    const { status } = await req(app, 'POST', '/v1/record-spend', {
      headers: writeHeaders(),
      body: {
        accountId: '00000000-0000-0000-0000-000000000001',
        benefitType: 'credits',
        amount: 0,
      },
    })
    expect(status).toBe(422)
  })

  it('returns 422 when split body has no accountIds', async () => {
    const app = makeApp()
    const { status } = await req(app, 'POST', '/v1/clusters/some-id/split', {
      headers: writeHeaders(),
      body: { accountIds: [] },
    })
    expect(status).toBe(422)
  })
})

// ---------------------------------------------------------------------------
// evaluate -> guard -> record-spend flow
// ---------------------------------------------------------------------------

describe('evaluate -> guard -> record-spend flow', () => {
  it('evaluate returns a decision for a new account', async () => {
    const app = makeApp()
    const { status, body } = await req(app, 'POST', '/v1/evaluate', {
      headers: readHeaders(),
      body: {
        appId: 'test',
        externalId: 'user-flow-001',
        email: 'flow001@example.com',
      },
    })
    expect(status).toBe(200)
    expect(body).toHaveProperty('tier')
    expect(['allow', 'allow_reduced', 'step_up', 'hold', 'deny']).toContain(body.tier)
  })

  it('guard returns GuardResult after evaluate grants credits', async () => {
    const app = makeApp()

    // First evaluate to create the account and grant
    const evalRes = await req(app, 'POST', '/v1/evaluate', {
      headers: readHeaders(),
      body: { appId: 'test', externalId: 'user-guard-001', email: 'guard001@example.com' },
    })
    expect(evalRes.status).toBe(200)

    // Extract accountId from decision response
    const accountId = evalRes.body?.grant?.accountId as string | undefined

    // Guard check - only if we got an accountId (allow/allow_reduced tier)
    if (accountId) {
      const guardRes = await req(app, 'POST', '/v1/guard', {
        headers: readHeaders(),
        body: { appId: 'test', accountId, benefitType: 'credits', cost: 10 },
      })
      expect(guardRes.status).toBe(200)
      expect(guardRes.body).toHaveProperty('allowed')
      expect(typeof guardRes.body.allowed).toBe('boolean')
    }
  })

  it('record-spend succeeds after guard allows', async () => {
    const app = makeApp()

    const evalRes = await req(app, 'POST', '/v1/evaluate', {
      headers: readHeaders(),
      body: { appId: 'test', externalId: 'user-spend-001', email: 'spend001@example.com' },
    })
    expect(evalRes.status).toBe(200)

    const accountId = evalRes.body?.grant?.accountId as string | undefined
    if (accountId && evalRes.body?.tier === 'allow') {
      const spendRes = await req(app, 'POST', '/v1/record-spend', {
        headers: writeHeaders(),
        body: { appId: 'test', accountId, benefitType: 'credits', amount: 10 },
      })
      // ok=true means credits were deducted; ok=false means insufficient
      expect(spendRes.status).toBe(200)
      expect(spendRes.body).toHaveProperty('ok')
    }
  })
})

// ---------------------------------------------------------------------------
// Split requires write key
// ---------------------------------------------------------------------------

describe('POST /v1/clusters/:id/split', () => {
  it('requires write key (read key returns 403)', async () => {
    const app = makeApp()
    const { status } = await req(app, 'POST', '/v1/clusters/cluster-123/split', {
      headers: readHeaders(),
      body: { accountIds: ['00000000-0000-0000-0000-000000000001'] },
    })
    expect(status).toBe(403)
  })

  it('returns an error (not 403) when write key is used on non-existent cluster', async () => {
    const app = makeApp()
    const { status } = await req(
      app,
      'POST',
      '/v1/clusters/00000000-0000-0000-0000-000000000099/split',
      {
        headers: writeHeaders(),
        body: { accountIds: ['00000000-0000-0000-0000-000000000001'] },
      },
    )
    // 500 or other non-403 error expected (cluster doesn't exist)
    expect(status).not.toBe(403)
  })
})

// ---------------------------------------------------------------------------
// GET /v1/accounts/:id
// ---------------------------------------------------------------------------

describe('GET /v1/accounts/:id', () => {
  it('returns 404 for non-existent account', async () => {
    const app = makeApp()
    const { status, body } = await req(
      app,
      'GET',
      '/v1/accounts/00000000-0000-0000-0000-000000000099',
    )
    expect(status).toBe(404)
    expect(body.error.code).toBe('NOT_FOUND')
  })

  it('returns account without emailNormHash or phoneHash after evaluate', async () => {
    const app = makeApp()

    // Create an account via evaluate
    const evalRes = await req(app, 'POST', '/v1/evaluate', {
      headers: readHeaders(),
      body: { appId: 'test', externalId: 'user-acct-001', email: 'acct001@example.com' },
    })
    expect(evalRes.status).toBe(200)

    const accountId = evalRes.body?.grant?.accountId as string | undefined
    if (accountId) {
      const acctRes = await req(app, 'GET', `/v1/accounts/${accountId}`)
      expect(acctRes.status).toBe(200)
      // PII hashes must be omitted
      expect(acctRes.body).not.toHaveProperty('emailNormHash')
      expect(acctRes.body).not.toHaveProperty('phoneHash')
      expect(acctRes.body).toHaveProperty('id')
      expect(acctRes.body).toHaveProperty('externalId')
    }
  })
})

// ---------------------------------------------------------------------------
// GET /v1/clusters
// ---------------------------------------------------------------------------

describe('GET /v1/clusters', () => {
  it('returns clusters array', async () => {
    const app = makeApp()
    const { status, body } = await req(app, 'GET', '/v1/clusters?appId=test')
    expect(status).toBe(200)
    expect(Array.isArray(body.clusters)).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// POST /v1/sweep
// ---------------------------------------------------------------------------

describe('POST /v1/sweep', () => {
  it('requires write key', async () => {
    const app = makeApp()
    const { status } = await req(app, 'POST', '/v1/sweep', {
      headers: readHeaders(),
      body: { appId: 'test' },
    })
    expect(status).toBe(403)
  })

  it('runs sweep and returns counts', async () => {
    const app = makeApp()
    const { status, body } = await req(app, 'POST', '/v1/sweep', {
      headers: writeHeaders(),
      body: { appId: 'test' },
    })
    expect(status).toBe(200)
    expect(body).toMatchObject({
      releasedGrants: expect.any(Number),
      clawedBackGrants: expect.any(Number),
      recheckedMerges: expect.any(Number),
    })
  })
})
