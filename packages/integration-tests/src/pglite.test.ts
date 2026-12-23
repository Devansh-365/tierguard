/**
 * Integration tests running against PGlite (always runs, no external dependencies).
 */

import { describe, it } from 'vitest'
import { makePGliteDb } from './helpers.js'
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
  scenarioTwoPhase,
  scenarioTwoPhaseHardMatch,
} from './scenarios.js'

describe('PGlite integration', () => {
  it('scenario 1: signup to spend', async () => {
    const db = makePGliteDb()
    await scenarioSignupToSpend(db)
  })

  it('scenario 2: farm detected late', async () => {
    const db = makePGliteDb()
    await scenarioFarmDetectedLate(db)
  })

  // Note: PGlite is single-threaded so true parallel advisory lock races cannot
  // occur. The scenario still verifies that two sequential evaluations with the
  // same hard signal produce exactly one cluster and sane state.
  it('scenario 3: race condition (sequential on PGlite)', async () => {
    const db = makePGliteDb()
    await scenarioRaceCondition(db)
  })

  // PGlite is single-threaded; Promise.all() is serialized, so the atomic
  // decrement is exercised but true concurrency is not. The invariants still hold.
  it('scenario 4: concurrency (serialized on PGlite)', async () => {
    const db = makePGliteDb()
    await scenarioConcurrency(db)
  })

  it('scenario 4b: daily cap under concurrency', async () => {
    const db = makePGliteDb()
    await scenarioDailyCap(db)
  })

  it('scenario 5: idempotency', async () => {
    const db = makePGliteDb()
    await scenarioIdempotency(db)
  })

  it('scenario 6: burst limit', async () => {
    const db = makePGliteDb()
    await scenarioBurstLimit(db)
  })

  it('scenario 7: two-phase', async () => {
    const db = makePGliteDb()
    await scenarioTwoPhase(db)
  })

  it('scenario 9: late signal farm (recordVerifiedSignals)', async () => {
    const db = makePGliteDb()
    await scenarioLateSignalFarm(db)
  })
  it('scenario 10: same-browser farm', async () => {
    await scenarioSameBrowserFarm(makePGliteDb())
  })

  it('scenario 11: shadow verdict', async () => {
    await scenarioShadowVerdict(makePGliteDb())
  })

  it('scenario 12: two-phase hard match', async () => {
    await scenarioTwoPhaseHardMatch(makePGliteDb())
  })

  it('scenario 13: phase-2 enforce mode withholds a released grant for a soft-signal farm', async () => {
    await scenarioPhase2EnforceGrant(makePGliteDb())
  })

  it('scenario 14: shadow mode phase-2 records stricter verdict but leaves grant released', async () => {
    await scenarioPhase2ShadowGrant(makePGliteDb())
  })

  it('scenario 15: phase-2 score equals single-phase score for same inputs', async () => {
    await scenarioPhase2ScoreMatchesSinglePhase(makePGliteDb())
  })

  it('scenario 16: phase-2 running twice is a no-op (idempotent)', async () => {
    await scenarioPhase2Idempotent(makePGliteDb())
  })
})
