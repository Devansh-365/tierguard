/**
 * Integration tests running against real Postgres (DATABASE_URL env var required).
 * Tests are skipped when DATABASE_URL is not set.
 */

import type { DatabasePort } from '@tierguard/shared'
import { afterAll, beforeAll, describe, it } from 'vitest'
import { makePostgresDb } from './helpers.js'
import {
  scenarioBurstLimit,
  scenarioConcurrency,
  scenarioDailyCap,
  scenarioFarmDetectedLate,
  scenarioIdempotency,
  scenarioLateSignalFarm,
  scenarioPhase2EnforceGrant,
  scenarioPhase2Idempotent,
  scenarioPhase2ScoreMatchesSinglePhase,
  scenarioPhase2ShadowGrant,
  scenarioRaceCondition,
  scenarioSameBrowserFarm,
  scenarioShadowVerdict,
  scenarioSignupToSpend,
  scenarioStatementTimeout,
  scenarioTwoPhase,
  scenarioTwoPhaseHardMatch,
} from './scenarios.js'

const databaseUrl = process.env.DATABASE_URL

// Use a unique appId-like prefix per test run to avoid cross-test pollution
// on a shared real Postgres database.

describe.skipIf(!databaseUrl)('Postgres integration', () => {
  let dbHandle: { db: DatabasePort; end: () => Promise<void> } | null = null

  beforeAll(async () => {
    dbHandle = await makePostgresDb()
  })

  afterAll(async () => {
    await dbHandle?.end()
  })

  it('scenario 1: signup to spend', async () => {
    if (!dbHandle) return
    await scenarioSignupToSpend(dbHandle.db)
  })

  it('scenario 2: farm detected late', async () => {
    if (!dbHandle) return
    await scenarioFarmDetectedLate(dbHandle.db)
  })

  it('scenario 3: race condition (true parallel on Postgres)', async () => {
    if (!dbHandle) return
    await scenarioRaceCondition(dbHandle.db)
  })

  it('scenario 4: concurrency (100 parallel recordSpend)', async () => {
    if (!dbHandle) return
    await scenarioConcurrency(dbHandle.db)
  })

  it('scenario 4b: daily cap under concurrency', async () => {
    if (!dbHandle) return
    await scenarioDailyCap(dbHandle.db)
  })

  it('scenario 5: idempotency', async () => {
    if (!dbHandle) return
    await scenarioIdempotency(dbHandle.db)
  })

  it('scenario 6: burst limit', async () => {
    if (!dbHandle) return
    await scenarioBurstLimit(dbHandle.db)
  })

  it('scenario 7: two-phase', async () => {
    if (!dbHandle) return
    await scenarioTwoPhase(dbHandle.db)
  })

  it('scenario 8: statement timeout', async () => {
    if (!dbHandle) return
    await scenarioStatementTimeout(dbHandle.db)
  })

  it('scenario 9: late signal farm (recordVerifiedSignals)', async () => {
    if (!dbHandle) return
    await scenarioLateSignalFarm(dbHandle.db)
  })
  it('scenario 10: same-browser farm', async () => {
    if (!dbHandle) return
    await scenarioSameBrowserFarm(dbHandle.db)
  })

  it('scenario 11: shadow verdict', async () => {
    if (!dbHandle) return
    await scenarioShadowVerdict(dbHandle.db)
  })

  it('scenario 12: two-phase hard match', async () => {
    if (!dbHandle) return
    await scenarioTwoPhaseHardMatch(dbHandle.db)
  })

  it('scenario 13: phase-2 enforce mode withholds a released grant for a soft-signal farm', async () => {
    if (!dbHandle) return
    await scenarioPhase2EnforceGrant(dbHandle.db)
  })

  it('scenario 14: shadow mode phase-2 records stricter verdict but leaves grant released', async () => {
    if (!dbHandle) return
    await scenarioPhase2ShadowGrant(dbHandle.db)
  })

  it('scenario 15: phase-2 score equals single-phase score for same inputs', async () => {
    if (!dbHandle) return
    await scenarioPhase2ScoreMatchesSinglePhase(dbHandle.db)
  })

  it('scenario 16: phase-2 running twice is a no-op (idempotent)', async () => {
    if (!dbHandle) return
    await scenarioPhase2Idempotent(dbHandle.db)
  })
})
