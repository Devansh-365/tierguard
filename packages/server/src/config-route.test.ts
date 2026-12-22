import { createCreditPolicy } from '@freemium-guard/credit-policy'
import { createPGliteDatabase } from '@freemium-guard/db-postgres'
import { resolveConfig } from '@freemium-guard/shared'
import { describe, expect, it } from 'vitest'
import { createServer } from './server.js'

describe('GET /v1/config', () => {
  it('returns policy values and never secrets or connection strings', async () => {
    const secret = 's3cr3t-'.repeat(10)
    const config = resolveConfig({
      hmacSecret: secret,
      appId: 'cfg-test',
      databaseUrl: 'postgres://fg_user:hunter2@db.internal:5432/app',
    })
    const app = createServer({
      db: createPGliteDatabase(),
      config,
      creditPolicy: createCreditPolicy(config.creditPolicy),
      apiKeys: { read: ['read-key-cfg'], write: ['write-key-cfg'] },
    })
    const res = await app.request('/v1/config', {
      headers: { Authorization: 'Bearer read-key-cfg' },
    })
    expect(res.status).toBe(200)
    const text = await res.text()
    expect(text).not.toContain('postgres://')
    expect(text).not.toContain('hunter2')
    expect(text).not.toContain(secret)
    expect(text).not.toContain('read-key-cfg')
    const body = JSON.parse(text)
    expect(body.appId).toBe('cfg-test')
    expect(body.creditPolicy.clawbackHours).toBe(config.creditPolicy.clawbackHours)
  })
})
