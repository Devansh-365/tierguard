import { describe, expect, it } from 'vitest'

import { runDoctor } from './commands/doctor.js'

describe('tg doctor --pglite', () => {
  it('passes HMAC key check when TIERGUARD_HMAC_SECRET is set', async () => {
    const saved = process.env['TIERGUARD_HMAC_SECRET']
    process.env['TIERGUARD_HMAC_SECRET'] = 'a'.repeat(64)

    try {
      const result = await runDoctor({ pglite: true, json: true })
      const hmacCheck = result.checks.find((c) => c.name === 'hmac-key')
      expect(hmacCheck?.status).toBe('ok')
    } finally {
      if (saved !== undefined) {
        process.env['TIERGUARD_HMAC_SECRET'] = saved
      } else {
        delete process.env['TIERGUARD_HMAC_SECRET']
      }
    }
  })

  it('fails HMAC key check when secret is absent', async () => {
    const saved = process.env['TIERGUARD_HMAC_SECRET']
    delete process.env['TIERGUARD_HMAC_SECRET']

    try {
      const result = await runDoctor({ pglite: true, json: true })
      const hmacCheck = result.checks.find((c) => c.name === 'hmac-key')
      expect(hmacCheck?.status).toBe('fail')
    } finally {
      if (saved !== undefined) process.env['TIERGUARD_HMAC_SECRET'] = saved
    }
  })

  it('connects to PGlite successfully', async () => {
    const result = await runDoctor({ pglite: true, json: true })
    const dbCheck = result.checks.find((c) => c.name === 'db-connect')
    expect(dbCheck?.status).toBe('ok')
  })

  it('runs magic email evaluate against PGlite', async () => {
    const saved = process.env['TIERGUARD_HMAC_SECRET']
    process.env['TIERGUARD_HMAC_SECRET'] = 'b'.repeat(64)

    try {
      const result = await runDoctor({ pglite: true, json: true })
      const magicCheck = result.checks.find((c) => c.name === 'magic-email')
      // Should succeed or fail gracefully (not throw)
      expect(magicCheck).toBeDefined()
      expect(['ok', 'fail', 'skip']).toContain(magicCheck?.status)
    } finally {
      if (saved !== undefined) {
        process.env['TIERGUARD_HMAC_SECRET'] = saved
      } else {
        delete process.env['TIERGUARD_HMAC_SECRET']
      }
    }
  })

  it('--json outputs valid JSON with ok and data fields', async () => {
    const output: string[] = []
    const original = console.log
    console.log = (...args: unknown[]) => output.push(args.join(' '))

    try {
      await runDoctor({ pglite: true, json: true })
    } finally {
      console.log = original
    }

    const jsonLines = output.filter((l) => l.trim().startsWith('{'))
    expect(jsonLines.length).toBeGreaterThan(0)

    for (const line of jsonLines) {
      const parsed = JSON.parse(line) as { ok: boolean; data?: unknown }
      expect(typeof parsed.ok).toBe('boolean')
      expect(parsed.data).toBeDefined()
    }
  })
})
