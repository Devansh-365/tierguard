import { describe, expect, it } from 'vitest'
import { mapDecision } from './mappers.js'

const baseRow = {
  id: '00000000-0000-0000-0000-000000000001',
  app_id: 'app',
  account_id: '00000000-0000-0000-0000-000000000002',
  trigger: 'signup',
  phase: 'sync',
  mode: 'shadow',
  tier: 'allow',
  score: 12,
  created_at: new Date('2026-12-01T00:00:00Z'),
}

describe('mapDecision reasons', () => {
  const reasons = [{ code: 'SHARED_IP', points: 8, detail: 'same network' }]

  it('accepts reasons already parsed as an array', () => {
    expect(mapDecision({ ...baseRow, reasons }).reasons).toEqual(reasons)
  })

  it('parses reasons returned as JSON text (postgres.js unsafe queries)', () => {
    expect(mapDecision({ ...baseRow, reasons: JSON.stringify(reasons) }).reasons).toEqual(reasons)
  })

  it('returns an empty list for malformed reasons instead of crashing', () => {
    expect(mapDecision({ ...baseRow, reasons: 'not json' }).reasons).toEqual([])
  })
})

describe('PGlite end()', () => {
  it('closes the database and can be called twice', async () => {
    const { createPGliteDatabase } = await import('./pglite-factory.js')
    const db = createPGliteDatabase()
    await db.transaction((tx) => tx.accounts.getByExternalId('app', 'nobody'))
    await db.end()
    await db.end()
    await expect(
      db.transaction((tx) => tx.accounts.getByExternalId('app', 'nobody')),
    ).rejects.toThrow()
  })
})
