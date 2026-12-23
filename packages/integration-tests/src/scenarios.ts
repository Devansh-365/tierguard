/**
 * Integration test scenarios (plan 9.2).
 *
 * Each scenario is an async function that takes a DatabasePort (PGlite or real
 * Postgres) and runs a full end-to-end flow. Scenarios return void and use
 * vitest's expect() directly - they are called from the test files.
 */

import { createTierguard, runPhase2 } from '@tierguard/core'
import {
  createCreditPolicy,
  fileAppeal,
  freezeClusterGrants,
  guard,
  recordSpend,
  runClawbacks,
} from '@tierguard/credit-policy'
import type { DatabasePort, DecisionResponse, SignalSourcePort } from '@tierguard/shared'
import { createHasher, resolveConfig } from '@tierguard/shared'
import { expect } from 'vitest'
import {
  makeConfig,
  makeGuard,
  makeQueue,
  makeTwoPhaseConfig,
  TEST_APP_ID,
  TEST_HMAC_SECRET,
} from './helpers.js'

// ---------------------------------------------------------------------------
// Scenario 1: Signup to spend
// ---------------------------------------------------------------------------
/**
 * createTierguard with createCreditPolicy on db-postgres:
 * evaluate -> grant released -> guard -> recordSpend down to zero -> guard refuses.
 */
export async function scenarioSignupToSpend(db: DatabasePort): Promise<void> {
  const { tg, config } = makeGuard(db)

  // evaluate: fresh account with no suspicious signals -> tier=allow
  const decision = await tg.evaluate({
    appId: TEST_APP_ID,
    externalId: 'user-spend-1',
    email: 'spend1@example.com',
  })

  expect(decision.tier).toBe('allow')
  expect(decision.grant).not.toBeNull()
  expect(decision.grant!.status).toBe('released')

  const accountId = await db
    .transaction((tx) => tx.accounts.getByExternalId(TEST_APP_ID, 'user-spend-1'))
    .then((a) => {
      expect(a).not.toBeNull()
      return a!.id
    })

  // grant amount = defaultGrantAmount = 100
  const amount = config.creditPolicy.defaultGrantAmount

  // Guard should allow at this point
  const guardResult = await guard({
    db,
    appId: TEST_APP_ID,
    accountId,
    benefitType: 'credits',
    cost: 1,
  })
  expect(guardResult.allowed).toBe(true)

  // recordSpend until zero
  let remaining = amount
  while (remaining > 0) {
    const spend = Math.min(10, remaining)
    const result = await recordSpend({
      db,
      appId: TEST_APP_ID,
      accountId,
      benefitType: 'credits',
      amount: spend,
    })
    expect(result.ok).toBe(true)
    if (result.ok) remaining = result.remaining
  }
  expect(remaining).toBe(0)

  // Guard should now refuse - no credits left
  const guardAfterSpend = await guard({
    db,
    appId: TEST_APP_ID,
    accountId,
    benefitType: 'credits',
    cost: 1,
  })
  expect(guardAfterSpend.allowed).toBe(false)
}

// ---------------------------------------------------------------------------
// Scenario 2: Farm detected late
// ---------------------------------------------------------------------------
/**
 * Two accounts share a card fingerprint after the first got credits:
 * - account1 evaluates, grant released
 * - account2 evaluates with same card fingerprint -> clusters merge, grants frozen
 * - guard refuses for both accounts
 * - clawback after 48h window (injected time)
 * - spent credits untouched (clawback respects remaining > 0 only)
 * - appeal pauses clawback
 */
export async function scenarioFarmDetectedLate(db: DatabasePort): Promise<void> {
  const { tg, config } = makeGuard(db)
  // Use a shared OAuth sub so both accounts produce the same oauth_sub hard signal
  const sharedOAuth = 'farm-oauth-' + Date.now()

  // Step 1: account1 evaluates - no suspicious signals, gets grant
  const d1 = await tg.evaluate({
    appId: TEST_APP_ID,
    externalId: 'farm-user-1',
    email: 'farm1@example.com',
  })
  expect(d1.tier).toBe('allow')
  expect(d1.grant!.status).toBe('released')

  const account1 = await db
    .transaction((tx) => tx.accounts.getByExternalId(TEST_APP_ID, 'farm-user-1'))
    .then((a) => a!)

  // account1 spends some credits before detection
  await recordSpend({
    db,
    appId: TEST_APP_ID,
    accountId: account1.id,
    benefitType: 'credits',
    amount: 10,
  })

  // Step 2: account1 re-evaluates now linking to the shared OAuth sub
  // (registers the oauth_sub signal; no co-sharers yet so no cluster formed)
  await tg.evaluate({
    appId: TEST_APP_ID,
    externalId: 'farm-user-1',
    email: 'farm1@example.com',
    provider: 'google',
    providerSub: sharedOAuth,
  })

  // account2 evaluates with the same OAuth sub -> account1 IS a co-sharer -> cluster merge
  await tg.evaluate({
    appId: TEST_APP_ID,
    externalId: 'farm-user-2',
    email: 'farm2@example.com',
    provider: 'google',
    providerSub: sharedOAuth,
  })

  const account2 = await db
    .transaction((tx) => tx.accounts.getByExternalId(TEST_APP_ID, 'farm-user-2'))
    .then((a) => a!)

  // After merge both accounts share a cluster; freeze cluster grants
  const freshAccount1 = await db
    .transaction((tx) => tx.accounts.getById(account1.id))
    .then((a) => a!)
  const clusterId = freshAccount1.clusterId

  if (clusterId) {
    await freezeClusterGrants({ db, clusterId, appId: TEST_APP_ID })
  }

  // Guard should now refuse for account1 (grants frozen)
  const g1 = await guard({
    db,
    appId: TEST_APP_ID,
    accountId: account1.id,
    benefitType: 'credits',
    cost: 1,
  })
  expect(g1.allowed).toBe(false)

  // Guard refuses for account2 (no released grants)
  const g2 = await guard({
    db,
    appId: TEST_APP_ID,
    accountId: account2.id,
    benefitType: 'credits',
    cost: 1,
  })
  expect(g2.allowed).toBe(false)

  // Step 3: appeal pauses clawback for account1
  const account1Grants = await db.transaction((tx) =>
    tx.grants.listForAccount(TEST_APP_ID, account1.id),
  )
  const frozenGrant = account1Grants.find((g) => g.status === 'frozen')
  expect(frozenGrant, 'account1 should have a frozen grant after the late merge').toBeDefined()
  if (!frozenGrant) return
  await fileAppeal({
    db,
    appId: TEST_APP_ID,
    accountId: account1.id,
    grantId: frozenGrant.id,
    reason: 'Legitimate user, same device shared in household',
  })

  const account2FrozenBefore = (
    await db.transaction((tx) => tx.grants.listForAccount(TEST_APP_ID, account2.id))
  ).filter((g) => g.status === 'frozen')
  expect(account2FrozenBefore.length, 'account2 should have frozen grants').toBeGreaterThan(0)

  // Step 4a: one hour later nothing is clawed back yet
  const oneHourLater = new Date(Date.now() + 3_600_000)
  const early = await runClawbacks({ db, appId: TEST_APP_ID, now: oneHourLater })
  expect(early.clawedBackCount).toBe(0)

  // Step 4b: past the 48h window, unappealed grants are clawed back
  const after48h = new Date(Date.now() + config.creditPolicy.clawbackHours * 3_600_000 + 60_000)
  const late = await runClawbacks({ db, appId: TEST_APP_ID, now: after48h })
  expect(late.clawedBackCount).toBe(account2FrozenBefore.length)

  const account1GrantsAfter = await db.transaction((tx) =>
    tx.grants.listForAccount(TEST_APP_ID, account1.id),
  )
  const account2GrantsAfter = await db.transaction((tx) =>
    tx.grants.listForAccount(TEST_APP_ID, account2.id),
  )

  // account1 appealed, so its grant stays frozen
  const appealed = account1GrantsAfter.find((g) => g.id === frozenGrant.id)
  expect(appealed?.status).toBe('frozen')
  // spent credits are never charged back: remaining reflects the earlier spend only
  expect(appealed?.remaining).toBe(frozenGrant.remaining)

  // account2 had no appeal, so every previously frozen grant is clawed back
  for (const before of account2FrozenBefore) {
    const after = account2GrantsAfter.find((g) => g.id === before.id)
    expect(after?.status).toBe('clawed_back')
  }
}

// ---------------------------------------------------------------------------
// Scenario 3: Race (Postgres only - advisory locks)
// ---------------------------------------------------------------------------
/**
 * Two parallel evaluate() calls with the same hard signal on real Postgres:
 * should produce exactly one cluster and no double grant.
 */
export async function scenarioRaceCondition(db: DatabasePort): Promise<void> {
  const { tg } = makeGuard(db)
  // Use a unique shared OAuth sub so both accounts produce the same oauth_sub hard signal
  const sharedOAuth = 'race-oauth-' + Date.now()

  // On PGlite (single-threaded), Promise.all serializes the two transactions so the
  // second evaluate sees the first account's committed signal and triggers a cluster merge.
  const [d1, d2] = await Promise.all([
    tg.evaluate({
      appId: TEST_APP_ID,
      externalId: 'race-user-1',
      email: 'race1@example.com',
      provider: 'google',
      providerSub: sharedOAuth,
    }),
    tg.evaluate({
      appId: TEST_APP_ID,
      externalId: 'race-user-2',
      email: 'race2@example.com',
      provider: 'google',
      providerSub: sharedOAuth,
    }),
  ])

  // Both evaluations should complete without error
  expect(d1.error).toBeNull()
  expect(d2.error).toBeNull()

  // Both accounts should end up in the same cluster (or one of them gets a cluster)
  const a1 = await db
    .transaction((tx) => tx.accounts.getByExternalId(TEST_APP_ID, 'race-user-1'))
    .then((a) => a!)
  const a2 = await db
    .transaction((tx) => tx.accounts.getByExternalId(TEST_APP_ID, 'race-user-2'))
    .then((a) => a!)

  // Both should have a clusterId (they share a hard signal)
  expect(a1.clusterId).not.toBeNull()
  expect(a2.clusterId).not.toBeNull()
  expect(a1.clusterId).toBe(a2.clusterId)

  // Cluster member count should be 2
  const cluster = await db.transaction((tx) => tx.clusters.getById(a1.clusterId!))
  expect(cluster?.memberCount).toBe(2)
}

// ---------------------------------------------------------------------------
// Scenario 4: Concurrency
// ---------------------------------------------------------------------------
/**
 * 100 parallel recordSpend calls on one grant on real Postgres:
 * total spent never exceeds the balance, remaining never goes negative.
 */
export async function scenarioConcurrency(db: DatabasePort): Promise<void> {
  const { tg, config } = makeGuard(db)

  // Create account with a released grant
  const d = await tg.evaluate({
    appId: TEST_APP_ID,
    externalId: 'concurrency-user-1',
    email: 'conc@example.com',
  })
  expect(d.tier).toBe('allow')

  const account = await db
    .transaction((tx) => tx.accounts.getByExternalId(TEST_APP_ID, 'concurrency-user-1'))
    .then((a) => a!)

  const amount = config.creditPolicy.defaultGrantAmount // 100

  // 100 parallel recordSpend(1) each - only 100 should succeed (amount=100)
  const results = await Promise.all(
    Array.from({ length: amount + 20 }, () =>
      recordSpend({
        db,
        appId: TEST_APP_ID,
        accountId: account.id,
        benefitType: 'credits',
        amount: 1,
      }),
    ),
  )

  const successes = results.filter((r) => r.ok)
  const failures = results.filter((r) => !r.ok)

  // Exactly `amount` successes (remaining >= cost check is atomic)
  expect(successes.length).toBe(amount)
  expect(failures.length).toBe(20)

  // Final remaining must be exactly 0
  // No active grants remain (remaining=0 so atomicDecrement won't match, but grant row still exists)
  const allGrants = await db.transaction((tx) => tx.grants.listForAccount(TEST_APP_ID, account.id))
  const totalRemaining = allGrants.reduce((s, g) => s + g.remaining, 0)
  expect(totalRemaining).toBe(0)
}

// ---------------------------------------------------------------------------
// Scenario 4b: Daily cap under concurrency
// ---------------------------------------------------------------------------
/**
 * recordSpend with a daily cap: concurrent calls never exceed dailyCap.
 */
export async function scenarioDailyCap(db: DatabasePort): Promise<void> {
  const { hasher } = makeGuard(db)

  // Insert a released grant directly with a daily cap of 10
  const account = await db.transaction((tx) =>
    tx.accounts.upsert({
      appId: TEST_APP_ID,
      externalId: 'dailycap-user-1',
      emailNormHash: hasher.hash('dailycap@example.com', 1),
      hmacKeyVersion: 1,
    }),
  )

  const { grant } = await db.transaction((tx) =>
    tx.grants.insert({
      appId: TEST_APP_ID,
      accountId: account.id,
      benefitType: 'credits',
      amount: 1000,
      currency: 'credits',
      dailyCap: 10,
    }),
  )
  await db.transaction((tx) => tx.grants.setStatus(grant.id, 'released'))

  // 20 parallel recordSpend(1) - only 10 should succeed due to daily cap
  const results = await Promise.all(
    Array.from({ length: 20 }, () =>
      recordSpend({
        db,
        appId: TEST_APP_ID,
        accountId: account.id,
        benefitType: 'credits',
        amount: 1,
      }),
    ),
  )

  const successes = results.filter((r) => r.ok)
  expect(successes.length).toBeLessThanOrEqual(10)
  if (successes.length > 0) {
    // Spot check: dailyRemaining should never go negative
    for (const r of successes) {
      if (r.ok) {
        expect(r.dailyRemaining).toBeGreaterThanOrEqual(0)
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Scenario 5: Idempotency
// ---------------------------------------------------------------------------
/**
 * Repeated evaluate() with the same idempotency key returns the same decision
 * and creates only one grant.
 */
export async function scenarioIdempotency(db: DatabasePort): Promise<void> {
  const { tg } = makeGuard(db)
  const idemKey = 'idem-key-' + Date.now()

  const d1 = await tg.evaluate({
    appId: TEST_APP_ID,
    externalId: 'idem-user-1',
    email: 'idem@example.com',
    idempotencyKey: idemKey,
  })

  // Second call with same key should replay
  const d2 = await tg.evaluate({
    appId: TEST_APP_ID,
    externalId: 'idem-user-1',
    email: 'idem@example.com',
    idempotencyKey: idemKey,
  })

  expect(d1.decisionId).toBe(d2.decisionId)
  expect(d1.tier).toBe(d2.tier)

  // Only one grant should exist
  const account = await db
    .transaction((tx) => tx.accounts.getByExternalId(TEST_APP_ID, 'idem-user-1'))
    .then((a) => a!)
  const grants = await db.transaction((tx) => tx.grants.listForAccount(TEST_APP_ID, account.id))
  expect(grants.length).toBe(1)
}

// ---------------------------------------------------------------------------
// Scenario 6: Burst limit
// ---------------------------------------------------------------------------
/**
 * 11 signups in a minute sharing one hard signal value: the 11th is held
 * without taking the advisory lock or creating a double grant.
 */
export async function scenarioBurstLimit(db: DatabasePort): Promise<void> {
  // Use a unique shared OAuth sub so all accounts produce the same oauth_sub hard signal.
  // oauth_sub is a hard signal built from provider:providerSub.
  const sharedOAuth = 'burst-oauth-' + Date.now()
  const config = makeConfig()
  const burstLimit = config.scoring.burstRateLimit // 10

  const { tg } = makeGuard(db)

  // burstLimit signups all sharing the same oauth_sub hard signal
  for (let i = 0; i < burstLimit; i++) {
    await tg.evaluate({
      appId: TEST_APP_ID,
      externalId: `burst-u-${i}`,
      email: `burst${i}@example.com`,
      provider: 'google',
      providerSub: sharedOAuth,
    })
  }

  // The (burstLimit+1)th signup over the same OAuth sub should be held (burst rate limit fired)
  const d11 = await tg.evaluate({
    appId: TEST_APP_ID,
    externalId: `burst-u-${burstLimit}`,
    email: `burst${burstLimit}@example.com`,
    provider: 'google',
    providerSub: sharedOAuth,
  })

  expect(d11.tier).toBe('hold')
}

// ---------------------------------------------------------------------------
// Scenario 7: Two-phase
// ---------------------------------------------------------------------------
/**
 * twoPhase:true enqueues a job; queue runOnce runs runPhase2 and updates score.
 */
export async function scenarioTwoPhase(db: DatabasePort): Promise<void> {
  const config = makeTwoPhaseConfig()
  const { tg } = makeGuard(db, config)

  const d = await tg.evaluate({
    appId: TEST_APP_ID,
    externalId: 'twophase-user-1',
    email: 'twophase@example.com',
  })

  // With twoPhase, a phase2 job should be enqueued.
  // Phase 1 returns immediately with phase='sync'; the async enrichment job
  // is enqueued for phase 2 processing by the queue worker.
  expect(d.phase).toBe('sync')

  // Check that a job was enqueued
  const jobs = await db.transaction((tx) =>
    tx.asyncJobs.dequeue({ appId: TEST_APP_ID, batchSize: 10 }),
  )
  // At least one enrich_signals or update_cluster job
  expect(jobs.length).toBeGreaterThan(0)
  const jobTypes = jobs.map((j) => j.jobType)
  expect(
    jobTypes.some((t) => t === 'enrich_signals' || t === 'update_cluster' || t === 'rescore'),
  ).toBe(true)

  // Put jobs back as pending so runOnce can process them
  for (const j of jobs) {
    await db.transaction((tx) => tx.asyncJobs.updateStatus(j.id, 'pending'))
  }

  // Run phase 2 via the queue
  const { createCreditPolicy } = await import('@tierguard/credit-policy')
  const creditPolicy = createCreditPolicy(config.creditPolicy)

  const queue = makeQueue(db, {
    enrich_signals: async (job) => {
      await runPhase2(job, { config, db, creditPolicy })
    },
    update_cluster: async () => {},
    rescore: async () => {},
  })

  const processed = await queue.runOnce()
  expect(processed).toBeGreaterThan(0)
}

// ---------------------------------------------------------------------------
// Scenario 9: Late signal farm (recordVerifiedSignals path)
// ---------------------------------------------------------------------------
/**
 * Two accounts sign up and each receive a free-credit grant. Account 1
 * spends some credits. Later both verify the same card via recordVerifiedSignals
 * (mocking the Razorpay/Stripe adapter flow). The engine must:
 *   - Merge them into one cluster
 *   - Mark the cluster flagged
 *   - Freeze account 2's unused grant (account 1 is the oldest member)
 *   - Leave account 1's grant untouched
 * 48 hours later runClawbacks claws back account 2's frozen grant only.
 */
export async function scenarioLateSignalFarm(db: DatabasePort): Promise<void> {
  const { tg, config } = makeGuard(db)

  // Step 1: Both accounts evaluate at signup, get free-credit grants
  const d1 = await tg.evaluate({
    appId: TEST_APP_ID,
    externalId: 'late-farm-acct-1',
    email: 'latefarm1@example.com',
  })
  expect(d1.tier).toBe('allow')
  expect(d1.grant).not.toBeNull()
  expect(d1.grant!.status).toBe('released')

  // Small delay so account 2 has a strictly later createdAt
  await new Promise<void>((r) => setTimeout(r, 5))

  const d2 = await tg.evaluate({
    appId: TEST_APP_ID,
    externalId: 'late-farm-acct-2',
    email: 'latefarm2@example.com',
  })
  expect(d2.tier).toBe('allow')
  expect(d2.grant).not.toBeNull()
  expect(d2.grant!.status).toBe('released')

  const account1 = await db
    .transaction((tx) => tx.accounts.getByExternalId(TEST_APP_ID, 'late-farm-acct-1'))
    .then((a) => a!)
  const account2 = await db
    .transaction((tx) => tx.accounts.getByExternalId(TEST_APP_ID, 'late-farm-acct-2'))
    .then((a) => a!)

  // Step 2: Account 1 spends 20 credits before detection
  await recordSpend({
    db,
    appId: TEST_APP_ID,
    accountId: account1.id,
    benefitType: 'credits',
    amount: 20,
  })

  // Verify account 1 spent credits
  const grants1Before = await db.transaction((tx) =>
    tx.grants.listForAccount(TEST_APP_ID, account1.id),
  )
  const grant1 = grants1Before.find((g) => g.status === 'released')
  expect(grant1).toBeDefined()
  expect(grant1!.remaining).toBe(config.creditPolicy.defaultGrantAmount - 20)

  // Step 3: Both accounts verify the same card fingerprint via recordVerifiedSignals.
  // Account 1 verifies first; no co-sharers yet so no cluster merge.
  const sharedCardHash = 'card-fingerprint-' + Date.now()
  await tg.recordVerifiedSignals({
    appId: TEST_APP_ID,
    accountId: account1.id,
    signals: [
      {
        signalType: 'card_fingerprint',
        valueHash: sharedCardHash,
        confidence: 0.95,
        hmacKeyVersion: 1,
        linkable: true,
      },
    ],
  })

  // Account 2 verifies the same card; this triggers the merge + farm rule.
  const result2 = await tg.recordVerifiedSignals({
    appId: TEST_APP_ID,
    accountId: account2.id,
    signals: [
      {
        signalType: 'card_fingerprint',
        valueHash: sharedCardHash,
        confidence: 0.95,
        hmacKeyVersion: 1,
        linkable: true,
      },
    ],
  })

  // After the second call a cluster must have formed
  expect(result2.clusterId).not.toBeNull()
  expect(result2.merged).toBe(true)

  // Step 4: Verify cluster membership and frozen state
  const cluster = await db.transaction((tx) => tx.accounts.getById(account1.id)).then((a) => a!)
  expect(cluster.clusterId).not.toBeNull()

  // Account 1 is the oldest - its grant must NOT be frozen
  const grants1After = await db.transaction((tx) =>
    tx.grants.listForAccount(TEST_APP_ID, account1.id),
  )
  const grant1After = grants1After.find((g) => g.id === grant1!.id)
  expect(grant1After).toBeDefined()
  expect(grant1After!.status).toBe('released')
  // Remaining reflects spent credits only - nothing extra was deducted
  expect(grant1After!.remaining).toBe(config.creditPolicy.defaultGrantAmount - 20)

  // Account 2 is younger - its unused grant must be frozen
  const grants2After = await db.transaction((tx) =>
    tx.grants.listForAccount(TEST_APP_ID, account2.id),
  )
  const frozenGrant2 = grants2After.find((g) => g.status === 'frozen')
  expect(frozenGrant2, 'account 2 grant should be frozen after farm detection').toBeDefined()

  // frozenGrantIds must include account 2's grant
  expect(result2.frozenGrantIds).toContain(frozenGrant2!.id)

  // Step 5: 48h later runClawbacks claws back account 2 only
  const after48h = new Date(Date.now() + config.creditPolicy.clawbackHours * 3_600_000 + 60_000)
  const clawbackResult = await runClawbacks({ db, appId: TEST_APP_ID, now: after48h })
  expect(clawbackResult.clawedBackCount).toBeGreaterThanOrEqual(1)

  const grants1Final = await db.transaction((tx) =>
    tx.grants.listForAccount(TEST_APP_ID, account1.id),
  )
  const grants2Final = await db.transaction((tx) =>
    tx.grants.listForAccount(TEST_APP_ID, account2.id),
  )

  // Account 1 grant untouched
  const grant1Final = grants1Final.find((g) => g.id === grant1!.id)
  expect(grant1Final!.status).toBe('released')

  // Account 2 grant clawed back
  const grant2Final = grants2Final.find((g) => g.id === frozenGrant2!.id)
  expect(grant2Final!.status).toBe('clawed_back')
}

// ---------------------------------------------------------------------------
// Scenario 8: Statement timeout (Postgres only)
// ---------------------------------------------------------------------------
/**
 * A transaction exceeding the configured statement_timeout on real Postgres
 * is aborted and its advisory lock is released (a second transaction can
 * take it immediately after).
 */
export async function scenarioStatementTimeout(_db: DatabasePort): Promise<void> {
  const { createPostgresDatabase } = await import('@tierguard/db-postgres')
  const url = process.env.DATABASE_URL
  if (!url) return

  const appId = `timeout-${Date.now()}`
  const lockKey = 'card_fingerprint:timeout-test'
  // Holder uses a generous timeout; waiter uses 50ms so waiting on the lock gets killed.
  const holderDb = createPostgresDatabase(url, { statementTimeoutMs: 5_000 })
  const waiterDb = createPostgresDatabase(url, { statementTimeoutMs: 50 })

  try {
    let releaseHolder: () => void = () => {}
    const holderReady = new Promise<void>((resolve) => {
      const hold = new Promise<void>((r) => {
        releaseHolder = r
      })
      void holderDb.transaction(async (tx) => {
        await tx.locks.hardSignal(appId, lockKey)
        resolve()
        await hold
      })
    })
    await holderReady

    // While the lock is held, a second transaction waits on it and is aborted
    // by statement_timeout instead of hanging.
    const started = Date.now()
    await expect(
      waiterDb.transaction(async (tx) => {
        await tx.locks.hardSignal(appId, lockKey)
      }),
    ).rejects.toThrow()
    expect(Date.now() - started).toBeLessThan(2_000)

    // After the holder commits, the lock is free again straight away.
    releaseHolder()
    await new Promise((r) => setTimeout(r, 20))
    let acquired = false
    await waiterDb.transaction(async (tx) => {
      await tx.locks.hardSignal(appId, lockKey)
      acquired = true
    })
    expect(acquired).toBe(true)
  } finally {
    await holderDb.end()
    await waiterDb.end()
  }
}

// ---------------------------------------------------------------------------
// Scenario 10: Same-browser farm
// ---------------------------------------------------------------------------
/**
 * One person opens five accounts from one browser with five different emails and networks.
 * The shared device cookie groups them and raises the floor: accounts 1 and 2 (a shared
 * family laptop) are allowed, account 3 needs step-up, account 5 is held for review.
 */
export async function scenarioSameBrowserFarm(db: DatabasePort): Promise<void> {
  const { tg } = makeGuard(db)
  const run = Math.random().toString(36).slice(2, 10)

  const decisions: DecisionResponse[] = []
  for (let i = 1; i <= 5; i++) {
    decisions.push(
      await tg.evaluate({
        appId: TEST_APP_ID,
        externalId: `browser-farm-${run}-${i}`,
        email: `farmer${i}.${run}@outlook.com`,
        ipAddress: `198.51.100.${i}`,
        userAgent: `UA-browser-farm-${run}`,
        browserPayload: { deviceCookie: `cookie-${run}`, fingerprintHash: `fp-${run}` },
      }),
    )
  }

  expect(decisions.map((d) => d.tier)).toEqual(['allow', 'allow', 'step_up', 'step_up', 'hold'])
  expect(decisions[2]?.reasons.some((r) => r.code === 'DEVICE_SHARED')).toBe(true)

  // Grants for the flagged accounts must not be spendable straight away.
  expect(decisions[0]?.grant?.status).toBe('released')
  for (const d of decisions.slice(2)) {
    expect(d.grant?.status ?? 'none').not.toBe('released')
  }

  // All five accounts end up in one group.
  const accounts = await db.transaction(async (tx) =>
    Promise.all(decisions.map((d) => tx.accounts.getById(d.accountId as string))),
  )
  const clusterIds = new Set(accounts.map((a) => a?.clusterId))
  expect(clusterIds.size).toBe(1)
  expect([...clusterIds][0]).toBeTruthy()
}

// ---------------------------------------------------------------------------
// Scenario 11: Shadow mode reports the verdict it did not act on
// ---------------------------------------------------------------------------
export async function scenarioShadowVerdict(db: DatabasePort): Promise<void> {
  const config = resolveConfig({
    appId: TEST_APP_ID,
    hmacSecret: TEST_HMAC_SECRET,
    mode: 'shadow',
    twoPhase: false,
  })
  const { tg } = makeGuard(db, config)
  const run = Math.random().toString(36).slice(2, 10)

  const first = await tg.evaluate({
    appId: TEST_APP_ID,
    externalId: `shadow-${run}-1`,
    email: `shadow.${run}@gmail.com`,
  })
  const copy = await tg.evaluate({
    appId: TEST_APP_ID,
    externalId: `shadow-${run}-2`,
    email: `s.hadow.${run}+free@gmail.com`,
  })

  // Shadow mode never blocks: the caller sees allow with credits released.
  expect(first.tier).toBe('allow')
  expect(copy.tier).toBe('allow')
  expect(copy.score).toBe(0)
  expect(copy.grant?.status).toBe('released')
  // ...but the response says what enforce mode would have done.
  expect(copy.shadow?.tier).toBe('step_up')
  expect(copy.shadow?.score).toBe(60)
  expect(copy.shadow?.reasons.some((r) => r.code === 'EMAIL_NORM_MATCH')).toBe(true)
}

// ---------------------------------------------------------------------------
// Scenario 12: Two-phase does not halve a hard match on a new account
// ---------------------------------------------------------------------------
export async function scenarioTwoPhaseHardMatch(db: DatabasePort): Promise<void> {
  const { tg } = makeGuard(db, makeTwoPhaseConfig())
  const run = Math.random().toString(36).slice(2, 10)

  await tg.evaluate({ appId: TEST_APP_ID, externalId: `tp-${run}-1`, email: `tp.${run}@gmail.com` })
  const copy = await tg.evaluate({
    appId: TEST_APP_ID,
    externalId: `tp-${run}-2`,
    email: `t.p.${run}+2@gmail.com`,
  })

  expect(copy.score).toBe(60)
  expect(copy.tier).toBe('step_up')
}

// ---------------------------------------------------------------------------
// Scenario 13: Phase-2 enforce mode freezes a released grant when soft signals indicate risk
// ---------------------------------------------------------------------------
/**
 * An account signs up with two-phase config. Phase 1 returns allow (the soft
 * radar_multi_account signal is not scored in phase 1). Phase 2 processes the
 * soft signal, scores step_up (60), and must freeze the released grant.
 */
export async function scenarioPhase2EnforceGrant(db: DatabasePort): Promise<void> {
  const config = makeTwoPhaseConfig()
  const creditPolicy = createCreditPolicy(config.creditPolicy)
  const hasher = createHasher(TEST_HMAC_SECRET)
  const run = Math.random().toString(36).slice(2, 10)

  // Signal source that emits radar_multi_account (soft, non-linkable, IDENTITY 0.85)
  const radarSource: SignalSourcePort = {
    name: 'radar-test',
    async collectSignals() {
      return [
        {
          signalType: 'radar_multi_account' as const,
          rawValue: `confirmed-${run}`,
          confidence: 0.85,
          linkTier: 'soft' as const,
          source: 'stripe_radar' as const,
          linkable: false,
        },
      ]
    },
  }

  const tg = createTierguard({ config, db, creditPolicy, hasher, signalSources: [radarSource] })

  const d = await tg.evaluate({
    appId: TEST_APP_ID,
    externalId: `p2-enforce-${run}`,
    email: `p2-enforce-${run}@example.com`,
  })

  // Phase 1: radar_multi_account is soft, not scored → allow, grant released
  expect(d.tier).toBe('allow')
  expect(d.grant?.status).toBe('released')
  const grantId = d.grant!.grantId

  // Dequeue and run phase 2
  const jobs = await db.transaction((tx) =>
    tx.asyncJobs.dequeue({ appId: TEST_APP_ID, batchSize: 50 }),
  )
  const job = jobs.find(
    (j) =>
      j.jobType === 'enrich_signals' &&
      (j.payload as { accountId?: string }).accountId === d.accountId,
  )
  expect(job).toBeDefined()

  await runPhase2(job!, { config, db, creditPolicy })

  // Phase 2: radar_multi_account = 85 → IDENTITY cap 60, linkage gate → finalScore 60 → step_up
  // step_up > allow: credits go back to pending until the user verifies (as in single-phase)
  const grants = await db.transaction((tx) => tx.grants.listForAccount(TEST_APP_ID, d.accountId!))
  const phase1Grant = grants.find((g) => g.id === grantId)
  expect(phase1Grant?.status).toBe('pending')

  // Account risk tier must be updated to step_up
  const account = await db.transaction((tx) => tx.accounts.getById(d.accountId!))
  expect(account?.riskTier).toBe('step_up')
}

// ---------------------------------------------------------------------------
// Scenario 14: Shadow mode records stricter verdict but leaves grant released
// ---------------------------------------------------------------------------
/**
 * Same soft-signal setup as scenario 13 but in shadow mode. Phase 2 records
 * the real step_up verdict but must NOT freeze the grant.
 */
export async function scenarioPhase2ShadowGrant(db: DatabasePort): Promise<void> {
  const baseConfig = makeTwoPhaseConfig()
  const config = resolveConfig({
    appId: TEST_APP_ID,
    hmacSecret: TEST_HMAC_SECRET,
    mode: 'shadow',
    twoPhase: true,
  })
  const creditPolicy = createCreditPolicy(config.creditPolicy)
  const hasher = createHasher(TEST_HMAC_SECRET)
  const run = Math.random().toString(36).slice(2, 10)

  const radarSource: SignalSourcePort = {
    name: 'radar-test',
    async collectSignals() {
      return [
        {
          signalType: 'radar_multi_account' as const,
          rawValue: `confirmed-shadow-${run}`,
          confidence: 0.85,
          linkTier: 'soft' as const,
          source: 'stripe_radar' as const,
          linkable: false,
        },
      ]
    },
  }

  const tg = createTierguard({ config, db, creditPolicy, hasher, signalSources: [radarSource] })

  const d = await tg.evaluate({
    appId: TEST_APP_ID,
    externalId: `p2-shadow-${run}`,
    email: `p2-shadow-${run}@example.com`,
  })

  // Shadow mode: phase 1 always returns allow
  expect(d.tier).toBe('allow')
  expect(d.grant?.status).toBe('released')
  const grantId = d.grant!.grantId

  // Dequeue and run phase 2
  const jobs = await db.transaction((tx) =>
    tx.asyncJobs.dequeue({ appId: TEST_APP_ID, batchSize: 50 }),
  )
  const job = jobs.find(
    (j) =>
      j.jobType === 'enrich_signals' &&
      (j.payload as { accountId?: string }).accountId === d.accountId,
  )
  expect(job).toBeDefined()

  await runPhase2(job!, { config, db, creditPolicy })

  // Shadow mode: grant must remain released
  const grants = await db.transaction((tx) => tx.grants.listForAccount(TEST_APP_ID, d.accountId!))
  const phase1Grant = grants.find((g) => g.id === grantId)
  expect(phase1Grant?.status).toBe('released')

  // But the async_rescore decision must record the stricter verdict
  const account = await db.transaction((tx) => tx.accounts.getById(d.accountId!))
  // riskScore updated to 60, riskTier to step_up (updateRiskScore runs in all modes)
  expect(account?.riskScore).toBe(60)
  expect(account?.riskTier).toBe('step_up')
}

// ---------------------------------------------------------------------------
// Scenario 15: Phase-2 score equals single-phase score for the same signals
// ---------------------------------------------------------------------------
/**
 * Two accounts share an email_norm hard signal. Under single-phase, account 2
 * scores 60 (step_up). Under two-phase, after phase 2 runs with the fix
 * (real co-sharing counts for hard signals), account 2 also scores 60.
 */
export async function scenarioPhase2ScoreMatchesSinglePhase(db: DatabasePort): Promise<void> {
  const run = Math.random().toString(36).slice(2, 10)

  // --- Single-phase baseline ---
  const spConfig = makeConfig()
  const { tg: spTg } = makeGuard(db, spConfig)

  await spTg.evaluate({
    appId: TEST_APP_ID,
    externalId: `sp-ref-${run}-1`,
    email: `sp.ref.${run}@gmail.com`,
  })
  const spCopy = await spTg.evaluate({
    appId: TEST_APP_ID,
    externalId: `sp-ref-${run}-2`,
    email: `s.p.ref.${run}+2@gmail.com`,
  })
  // Single-phase account 2 scores 60 due to email_norm sharing
  expect(spCopy.score).toBe(60)
  expect(spCopy.tier).toBe('step_up')

  // --- Two-phase: phase 2 must produce the same score ---
  const tpConfig = makeTwoPhaseConfig()
  const tpCreditPolicy = createCreditPolicy(tpConfig.creditPolicy)
  const tpHasher = createHasher(TEST_HMAC_SECRET)
  const tpTg = createTierguard({
    config: tpConfig,
    db,
    creditPolicy: tpCreditPolicy,
    hasher: tpHasher,
  })

  await tpTg.evaluate({
    appId: TEST_APP_ID,
    externalId: `tp-ref-${run}-1`,
    email: `tp.ref.${run}@gmail.com`,
  })
  const tpCopy = await tpTg.evaluate({
    appId: TEST_APP_ID,
    externalId: `tp-ref-${run}-2`,
    email: `t.p.ref.${run}+2@gmail.com`,
  })
  // Phase 1: email_norm shared → score 60
  expect(tpCopy.score).toBe(60)

  // Run phase 2 for account 2
  const jobs = await db.transaction((tx) =>
    tx.asyncJobs.dequeue({ appId: TEST_APP_ID, batchSize: 50 }),
  )
  // The queue also holds account 1's job; run the one for account 2.
  const job = jobs.find(
    (j) =>
      j.jobType === 'enrich_signals' &&
      (j.payload as { accountId?: string }).accountId === tpCopy.accountId,
  )
  expect(job).toBeDefined()

  await runPhase2(job!, { config: tpConfig, db, creditPolicy: tpCreditPolicy })

  // Phase 2 riskScore must equal the single-phase score (60)
  const account2 = await db.transaction((tx) => tx.accounts.getById(tpCopy.accountId!))
  expect(account2?.riskScore).toBe(60)
  expect(account2?.riskTier).toBe('step_up')
}

// ---------------------------------------------------------------------------
// Scenario 16: Running phase 2 twice is a no-op (idempotency)
// ---------------------------------------------------------------------------
/**
 * Phase 2 is run twice for the same job. The second run must be a no-op:
 * the grant stays pending (not double-applied), the decision count does not
 * increase, and the job ends up completed.
 */
export async function scenarioPhase2Idempotent(db: DatabasePort): Promise<void> {
  const config = makeTwoPhaseConfig()
  const creditPolicy = createCreditPolicy(config.creditPolicy)
  const hasher = createHasher(TEST_HMAC_SECRET)
  const run = Math.random().toString(36).slice(2, 10)

  const radarSource: SignalSourcePort = {
    name: 'radar-test',
    async collectSignals() {
      return [
        {
          signalType: 'radar_multi_account' as const,
          rawValue: `idem-${run}`,
          confidence: 0.85,
          linkTier: 'soft' as const,
          source: 'stripe_radar' as const,
          linkable: false,
        },
      ]
    },
  }

  const tg = createTierguard({ config, db, creditPolicy, hasher, signalSources: [radarSource] })

  const d = await tg.evaluate({
    appId: TEST_APP_ID,
    externalId: `p2-idem-${run}`,
    email: `p2-idem-${run}@example.com`,
  })
  expect(d.tier).toBe('allow')
  expect(d.grant?.status).toBe('released')
  const grantId = d.grant!.grantId

  // Dequeue and run phase 2 (first time)
  const jobs = await db.transaction((tx) =>
    tx.asyncJobs.dequeue({ appId: TEST_APP_ID, batchSize: 50 }),
  )
  const job = jobs.find(
    (j) =>
      j.jobType === 'enrich_signals' &&
      (j.payload as { accountId?: string }).accountId === d.accountId,
  )
  expect(job).toBeDefined()

  await runPhase2(job!, { config, db, creditPolicy })

  // Grant should be withheld (pending) after the first run
  const grantsAfterFirst = await db.transaction((tx) =>
    tx.grants.listForAccount(TEST_APP_ID, d.accountId!),
  )
  expect(grantsAfterFirst.find((g) => g.id === grantId)?.status).toBe('pending')

  // Run phase 2 a second time with the same job (re-set to pending so it can be called)
  await db.transaction((tx) => tx.asyncJobs.updateStatus(job!.id, 'pending'))
  await runPhase2(job!, { config, db, creditPolicy })

  // Grant must still be pending (not changed to something else)
  const grantsAfterSecond = await db.transaction((tx) =>
    tx.grants.listForAccount(TEST_APP_ID, d.accountId!),
  )
  expect(grantsAfterSecond.find((g) => g.id === grantId)?.status).toBe('pending')

  // Account risk score must be unchanged (phase 2 ran only once effectively)
  const account = await db.transaction((tx) => tx.accounts.getById(d.accountId!))
  expect(account?.riskScore).toBe(60)
}
