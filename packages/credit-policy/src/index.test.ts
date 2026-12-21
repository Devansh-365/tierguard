import { randomUUID } from 'node:crypto'
import type { CreditPolicyConfig, Grant, TierGrantRule } from '@freemium-guard/shared'
import type { InMemoryDatabase } from '@freemium-guard/shared/testing'
import { createInMemoryDatabase, MAGIC_APP_ID } from '@freemium-guard/shared/testing'
import { beforeEach, describe, expect, it } from 'vitest'
import { ZodError } from 'zod'
import {
  completeVerification,
  createCreditPolicy,
  DEFAULT_TIER_RULES,
  fileAppeal,
  freezeClusterGrants,
  guard,
  recordSpend,
  releaseDueGrants,
  resolveAppeal,
  runClawbacks,
} from './index.js'

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const APP_ID = MAGIC_APP_ID

const DEFAULT_CONFIG: CreditPolicyConfig = {
  clawbackHours: 48,
  failureMode: 'open',
  defaultGrantAmount: 1000,
  currency: 'credits',
}

/** Insert a grant directly into the in-memory store with a specific status. */
async function insertGrant(
  db: InMemoryDatabase,
  overrides: {
    appId?: string
    accountId: string
    benefitType?: string
    amount?: number
    status?: Grant['status']
    dailyCap?: number | null
    dailySpent?: number
    dailySpentDate?: string | null
    modelTier?: Grant['modelTier']
    expiresAt?: Date | null
    releaseAt?: Date | null
    frozenAt?: Date | null
  },
): Promise<Grant> {
  const benefitType = overrides.benefitType ?? 'credits'
  const amount = overrides.amount ?? 500
  const decisionId = randomUUID()

  return db.transaction(async (tx) => {
    const { grant } = await tx.grants.insert({
      appId: overrides.appId ?? APP_ID,
      accountId: overrides.accountId,
      benefitType,
      amount,
      dailyCap: overrides.dailyCap,
      modelTier: overrides.modelTier ?? 'standard',
      expiresAt: overrides.expiresAt,
      releaseAt: overrides.releaseAt ?? null,
      decisionId,
    })

    if (overrides.status && overrides.status !== 'pending') {
      await tx.grants.setStatus(grant.id, overrides.status)
    }

    // Patch daily spend fields directly on the store (not exposed by the port)
    if (overrides.dailySpent !== undefined || overrides.dailySpentDate !== undefined) {
      const existing = db.store.grants.get(grant.id)
      if (existing) {
        db.store.grants.set(grant.id, {
          ...existing,
          status: overrides.status ?? existing.status,
          dailySpent: overrides.dailySpent ?? 0,
          dailySpentDate: overrides.dailySpentDate ?? null,
          frozenAt: overrides.frozenAt ?? existing.frozenAt,
        })
      }
    } else if (overrides.frozenAt) {
      const existing = db.store.grants.get(grant.id)
      if (existing) {
        db.store.grants.set(grant.id, { ...existing, frozenAt: overrides.frozenAt })
      }
    }

    return db.store.grants.get(grant.id) ?? grant
  })
}

/** Create an account and return its id. */
async function createAccount(db: InMemoryDatabase, externalId?: string): Promise<string> {
  return db.transaction(async (tx) => {
    const account = await tx.accounts.upsert({
      appId: APP_ID,
      externalId: externalId ?? randomUUID(),
      emailNormHash: randomUUID(),
      hmacKeyVersion: 1,
    })
    return account.id
  })
}

/** Create a cluster with a given status and attach accounts to it. */
async function createClusterWithAccounts(
  db: InMemoryDatabase,
  accountIds: string[],
  status: 'active' | 'flagged' | 'frozen' | 'reviewed' | 'banned' = 'active',
): Promise<string> {
  return db.transaction(async (tx) => {
    const cluster = await tx.clusters.create(APP_ID)
    for (const id of accountIds) {
      await tx.accounts.updateCluster(id, cluster.id)
    }
    if (status !== 'active') {
      await tx.clusters.updateStatus(cluster.id, status)
    }
    return cluster.id
  })
}

// ---------------------------------------------------------------------------
// createCreditPolicy / planGrant
// ---------------------------------------------------------------------------

describe('createCreditPolicy', () => {
  const engine = createCreditPolicy(DEFAULT_CONFIG)
  const baseInput = {
    appId: APP_ID,
    accountId: randomUUID(),
    score: 10,
    reasons: [],
    benefitType: 'credits',
    grantPeriod: null,
    now: new Date('2026-01-01T00:00:00Z'),
  } as const

  it('allow: releases immediately with standard model and full amount', () => {
    const plan = engine.planGrant({ ...baseInput, tier: 'allow' })
    expect(plan.status).toBe('released')
    expect(plan.amount).toBe(1000)
    expect(plan.modelTier).toBe('standard')
    expect(plan.releaseAt).toBeNull()
    expect(plan.dailyCap).toBeNull()
  })

  it('allow_reduced: creates pending grant with 24h delay, reduced amount and daily cap', () => {
    const plan = engine.planGrant({ ...baseInput, tier: 'allow_reduced' })
    expect(plan.status).toBe('pending')
    expect(plan.amount).toBe(500)
    expect(plan.modelTier).toBe('reduced')
    expect(plan.dailyCap).toBe(250)
    expect(plan.releaseAt).not.toBeNull()
    // releaseAt should be ~24h from now
    const diff = (plan.releaseAt?.getTime() ?? 0) - baseInput.now.getTime()
    expect(diff).toBeCloseTo(24 * 3_600_000, -3)
  })

  it('step_up: creates pending grant requiring otp_or_card verification', () => {
    const plan = engine.planGrant({ ...baseInput, tier: 'step_up' })
    expect(plan.status).toBe('pending')
    expect(plan.amount).toBe(1000)
    expect(plan.modelTier).toBe('standard')
    expect(plan.requiresVerification).toBe('otp_or_card')
    expect(plan.releaseAt).toBeNull()
  })

  it('hold: creates pending grant with cheapest model and no verification', () => {
    const plan = engine.planGrant({ ...baseInput, tier: 'hold' })
    expect(plan.status).toBe('pending')
    expect(plan.modelTier).toBe('cheapest')
    expect(plan.requiresVerification).toBeNull()
    expect(plan.amount).toBe(1000)
  })

  it('deny: returns status=none with amount=0', () => {
    const plan = engine.planGrant({ ...baseInput, tier: 'deny' })
    expect(plan.status).toBe('none')
    expect(plan.amount).toBe(0)
  })

  it('allows override for a specific tier', () => {
    const custom = createCreditPolicy(DEFAULT_CONFIG, {
      allow: {
        amount: 2000,
        delayHours: 0,
        dailyCap: null,
        modelTier: 'standard',
        expiresInDays: null,
        requiresVerification: null,
      },
    })
    const plan = custom.planGrant({ ...baseInput, tier: 'allow' })
    expect(plan.amount).toBe(2000)
  })

  it('throws ZodError for invalid override rule', () => {
    expect(() =>
      createCreditPolicy(DEFAULT_CONFIG, {
        allow: {
          amount: -1,
          delayHours: 0,
          dailyCap: null,
          modelTier: 'standard',
          expiresInDays: null,
          requiresVerification: null,
        } as unknown as TierGrantRule,
      }),
    ).toThrow(ZodError)
  })

  it('expiresAt is set for allow_reduced (30 days)', () => {
    const plan = engine.planGrant({ ...baseInput, tier: 'allow_reduced' })
    const diff = (plan.expiresAt?.getTime() ?? 0) - baseInput.now.getTime()
    expect(diff).toBeCloseTo(30 * 86_400_000, -3)
  })

  it('expiresAt is null for allow (never expires)', () => {
    const plan = engine.planGrant({ ...baseInput, tier: 'allow' })
    expect(plan.expiresAt).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// DEFAULT_TIER_RULES
// ---------------------------------------------------------------------------

describe('DEFAULT_TIER_RULES', () => {
  it('has all five tiers', () => {
    expect(DEFAULT_TIER_RULES).toHaveProperty('allow')
    expect(DEFAULT_TIER_RULES).toHaveProperty('allow_reduced')
    expect(DEFAULT_TIER_RULES).toHaveProperty('step_up')
    expect(DEFAULT_TIER_RULES).toHaveProperty('hold')
    expect(DEFAULT_TIER_RULES).toHaveProperty('deny')
  })

  it('allow has amount=1000 and standard model', () => {
    expect(DEFAULT_TIER_RULES.allow.amount).toBe(1000)
    expect(DEFAULT_TIER_RULES.allow.modelTier).toBe('standard')
    expect(DEFAULT_TIER_RULES.allow.delayHours).toBe(0)
  })

  it('deny has amount=0', () => {
    expect(DEFAULT_TIER_RULES.deny.amount).toBe(0)
  })
})

// ---------------------------------------------------------------------------
// guard()
// ---------------------------------------------------------------------------

describe('guard()', () => {
  let db: InMemoryDatabase
  let accountId: string

  beforeEach(async () => {
    db = createInMemoryDatabase()
    accountId = await createAccount(db)
  })

  it('NO_GRANT when account has no grants', async () => {
    const result = await guard({ db, appId: APP_ID, accountId, benefitType: 'credits', cost: 10 })
    expect(result.allowed).toBe(false)
    expect(result.reason).toBe('NO_GRANT')
  })

  it('allows spend when active grant has enough remaining', async () => {
    await insertGrant(db, { accountId, amount: 500, status: 'released', modelTier: 'standard' })
    const result = await guard({ db, appId: APP_ID, accountId, benefitType: 'credits', cost: 100 })
    expect(result.allowed).toBe(true)
    expect(result.reason).toBeNull()
    expect(result.remainingCredits).toBe(500)
    expect(result.modelTier).toBe('standard')
  })

  it('INSUFFICIENT_CREDITS when cost exceeds remaining', async () => {
    await insertGrant(db, { accountId, amount: 50, status: 'released' })
    const result = await guard({ db, appId: APP_ID, accountId, benefitType: 'credits', cost: 100 })
    expect(result.allowed).toBe(false)
    expect(result.reason).toBe('INSUFFICIENT_CREDITS')
  })

  it('GRANT_FROZEN when the only grant is frozen', async () => {
    await insertGrant(db, { accountId, amount: 500, status: 'frozen' })
    const result = await guard({ db, appId: APP_ID, accountId, benefitType: 'credits', cost: 10 })
    expect(result.allowed).toBe(false)
    expect(result.reason).toBe('GRANT_FROZEN')
  })

  it('GRANT_EXPIRED when grant is past expiresAt', async () => {
    const yesterday = new Date(Date.now() - 86_400_000)
    await insertGrant(db, {
      accountId,
      amount: 500,
      status: 'released',
      expiresAt: yesterday,
    })
    const result = await guard({ db, appId: APP_ID, accountId, benefitType: 'credits', cost: 10 })
    expect(result.allowed).toBe(false)
    expect(result.reason).toBe('GRANT_EXPIRED')
  })

  it('DAILY_CAP_REACHED when today spend + cost exceeds daily cap', async () => {
    const today = new Date().toISOString().slice(0, 10)
    await insertGrant(db, {
      accountId,
      amount: 1000,
      status: 'released',
      dailyCap: 100,
      dailySpent: 90,
      dailySpentDate: today,
    })
    const result = await guard({ db, appId: APP_ID, accountId, benefitType: 'credits', cost: 20 })
    expect(result.allowed).toBe(false)
    expect(result.reason).toBe('DAILY_CAP_REACHED')
  })

  it('CLUSTER_BANNED when account cluster is banned', async () => {
    await insertGrant(db, { accountId, amount: 500, status: 'released' })
    await createClusterWithAccounts(db, [accountId], 'banned')
    const result = await guard({ db, appId: APP_ID, accountId, benefitType: 'credits', cost: 10 })
    expect(result.allowed).toBe(false)
    expect(result.reason).toBe('CLUSTER_BANNED')
  })

  it('dailyRemaining is computed correctly', async () => {
    const today = new Date().toISOString().slice(0, 10)
    await insertGrant(db, {
      accountId,
      amount: 1000,
      status: 'released',
      dailyCap: 200,
      dailySpent: 50,
      dailySpentDate: today,
    })
    const result = await guard({ db, appId: APP_ID, accountId, benefitType: 'credits', cost: 10 })
    expect(result.allowed).toBe(true)
    expect(result.dailyRemaining).toBe(150) // 200 - 50
  })

  it('daily cap rollover: past dailySpentDate treated as 0', async () => {
    // Grant has dailySpent=99 from yesterday - should be treated as 0 today
    await insertGrant(db, {
      accountId,
      amount: 1000,
      status: 'released',
      dailyCap: 100,
      dailySpent: 99,
      dailySpentDate: '2020-01-01',
    })
    const result = await guard({ db, appId: APP_ID, accountId, benefitType: 'credits', cost: 100 })
    expect(result.allowed).toBe(true) // 0 (rollover) + 100 <= 100
  })
})

// ---------------------------------------------------------------------------
// recordSpend()
// ---------------------------------------------------------------------------

describe('recordSpend()', () => {
  let db: InMemoryDatabase
  let accountId: string

  beforeEach(async () => {
    db = createInMemoryDatabase()
    accountId = await createAccount(db)
  })

  it('deducts credits and returns remaining', async () => {
    await insertGrant(db, { accountId, amount: 500, status: 'released' })
    const result = await recordSpend({
      db,
      appId: APP_ID,
      accountId,
      benefitType: 'credits',
      amount: 100,
    })
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.remaining).toBe(400)
    }
  })

  it('returns NO_GRANT when no grants exist', async () => {
    const result = await recordSpend({
      db,
      appId: APP_ID,
      accountId,
      benefitType: 'credits',
      amount: 10,
    })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.reason).toBe('NO_GRANT')
  })

  it('returns INSUFFICIENT_CREDITS when cost exceeds remaining', async () => {
    await insertGrant(db, { accountId, amount: 10, status: 'released' })
    const result = await recordSpend({
      db,
      appId: APP_ID,
      accountId,
      benefitType: 'credits',
      amount: 100,
    })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.reason).toBe('INSUFFICIENT_CREDITS')
  })

  it('dailyRemaining with daily cap', async () => {
    await insertGrant(db, {
      accountId,
      amount: 1000,
      status: 'released',
      dailyCap: 200,
    })
    const result = await recordSpend({
      db,
      appId: APP_ID,
      accountId,
      benefitType: 'credits',
      amount: 50,
    })
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.dailyRemaining).toBe(150) // 200 - 50
    }
  })

  it('remaining never goes negative', async () => {
    await insertGrant(db, { accountId, amount: 10, status: 'released' })
    // Try to spend more than available - should fail
    const r1 = await recordSpend({
      db,
      appId: APP_ID,
      accountId,
      benefitType: 'credits',
      amount: 15,
    })
    expect(r1.ok).toBe(false)
    // Remaining should still be 10
    const grants = await db.transaction((tx) => tx.grants.listForAccount(APP_ID, accountId))
    expect(grants[0]?.remaining).toBe(10)
  })
})

// ---------------------------------------------------------------------------
// freezeClusterGrants()
// ---------------------------------------------------------------------------

describe('freezeClusterGrants()', () => {
  let db: InMemoryDatabase
  let accountId: string
  let clusterId: string

  beforeEach(async () => {
    db = createInMemoryDatabase()
    accountId = await createAccount(db)
    clusterId = await createClusterWithAccounts(db, [accountId])
  })

  it('freezes released grants for accounts in the cluster', async () => {
    await insertGrant(db, { accountId, amount: 500, status: 'released' })
    const result = await freezeClusterGrants({ db, clusterId, appId: APP_ID })
    expect(result.frozenCount).toBe(1)

    const grants = await db.transaction((tx) => tx.grants.listForAccount(APP_ID, accountId))
    expect(grants[0]?.status).toBe('frozen')
  })

  it('freezes pending grants for accounts in the cluster', async () => {
    await insertGrant(db, { accountId, amount: 500, status: 'pending' })
    const result = await freezeClusterGrants({ db, clusterId, appId: APP_ID })
    expect(result.frozenCount).toBe(1)
    const grants = await db.transaction((tx) => tx.grants.listForAccount(APP_ID, accountId))
    expect(grants[0]?.status).toBe('frozen')
  })

  it('guard rejects frozen grant', async () => {
    await insertGrant(db, { accountId, amount: 500, status: 'frozen' })
    const result = await guard({ db, appId: APP_ID, accountId, benefitType: 'credits', cost: 10 })
    expect(result.allowed).toBe(false)
    expect(result.reason).toBe('GRANT_FROZEN')
  })
})

// ---------------------------------------------------------------------------
// Appeal lifecycle
// ---------------------------------------------------------------------------

describe('appeal lifecycle', () => {
  let db: InMemoryDatabase
  let accountId: string
  let _clusterId: string

  beforeEach(async () => {
    db = createInMemoryDatabase()
    accountId = await createAccount(db)
    _clusterId = await createClusterWithAccounts(db, [accountId])
  })

  it('fileAppeal creates a pending appeal', async () => {
    const grant = await insertGrant(db, { accountId, amount: 500, status: 'frozen' })
    const { appeal } = await fileAppeal({
      db,
      appId: APP_ID,
      accountId,
      grantId: grant.id,
      reason: 'False positive - this is my only account',
    })
    expect(appeal.status).toBe('pending')
    expect(appeal.grantId).toBe(grant.id)
  })

  it('runClawbacks pauses when a pending appeal exists', async () => {
    const frozenAt = new Date(Date.now() - 72 * 3_600_000) // 72h ago
    const grant = await insertGrant(db, {
      accountId,
      amount: 500,
      status: 'frozen',
      frozenAt,
    })
    // File an appeal - this should pause the clawback
    await fileAppeal({
      db,
      appId: APP_ID,
      accountId,
      grantId: grant.id,
      reason: 'Please review',
    })
    // Now run clawbacks with 48h cutoff - grant is 72h old but has pending appeal
    const result = await runClawbacks({ db, appId: APP_ID, clawbackHours: 48 })
    expect(result.clawedBackCount).toBe(0)
    const grants = await db.transaction((tx) => tx.grants.listForAccount(APP_ID, accountId))
    expect(grants[0]?.status).toBe('frozen') // still frozen
  })

  it('resolveAppeal approve unfreezes the grant', async () => {
    const grant = await insertGrant(db, { accountId, amount: 500, status: 'frozen' })
    const { appeal } = await fileAppeal({
      db,
      appId: APP_ID,
      accountId,
      grantId: grant.id,
      reason: 'Please review',
    })
    const result = await resolveAppeal({
      db,
      appealId: appeal.id,
      grantId: grant.id,
      outcome: 'approve',
      reviewedBy: 'admin',
    })
    expect(result.released).toBe(true)
    expect(result.grant?.status).toBe('released')
  })

  it('resolveAppeal reject allows clawback to proceed', async () => {
    const frozenAt = new Date(Date.now() - 72 * 3_600_000) // 72h ago
    const grant = await insertGrant(db, {
      accountId,
      amount: 500,
      status: 'frozen',
      frozenAt,
    })
    const { appeal } = await fileAppeal({
      db,
      appId: APP_ID,
      accountId,
      grantId: grant.id,
      reason: 'Please review',
    })
    // Reject the appeal
    await resolveAppeal({
      db,
      appealId: appeal.id,
      grantId: grant.id,
      outcome: 'reject',
      reviewedBy: 'admin',
    })
    // Now clawback should proceed (no pending appeal)
    const result = await runClawbacks({ db, appId: APP_ID, clawbackHours: 48 })
    expect(result.clawedBackCount).toBe(1)
    const grants = await db.transaction((tx) => tx.grants.listForAccount(APP_ID, accountId))
    expect(grants[0]?.status).toBe('clawed_back')
  })
})

// ---------------------------------------------------------------------------
// runClawbacks()
// ---------------------------------------------------------------------------

describe('runClawbacks()', () => {
  let db: InMemoryDatabase
  let accountId: string

  beforeEach(async () => {
    db = createInMemoryDatabase()
    accountId = await createAccount(db)
  })

  it('does not clawback grants frozen less than 48h ago', async () => {
    const frozenAt = new Date(Date.now() - 24 * 3_600_000) // only 24h ago
    await insertGrant(db, { accountId, amount: 500, status: 'frozen', frozenAt })
    const result = await runClawbacks({ db, appId: APP_ID })
    expect(result.clawedBackCount).toBe(0)
  })

  it('claws back grants frozen more than 48h ago', async () => {
    const frozenAt = new Date(Date.now() - 72 * 3_600_000) // 72h ago
    await insertGrant(db, { accountId, amount: 500, status: 'frozen', frozenAt })
    const result = await runClawbacks({ db, appId: APP_ID, clawbackHours: 48 })
    expect(result.clawedBackCount).toBe(1)
    const grants = await db.transaction((tx) => tx.grants.listForAccount(APP_ID, accountId))
    expect(grants[0]?.status).toBe('clawed_back')
  })

  it('supports configurable clawbackHours', async () => {
    const frozenAt = new Date(Date.now() - 25 * 3_600_000) // 25h ago
    await insertGrant(db, { accountId, amount: 500, status: 'frozen', frozenAt })
    // With 24h window, this should be clawed back
    const result = await runClawbacks({ db, appId: APP_ID, clawbackHours: 24 })
    expect(result.clawedBackCount).toBe(1)
  })
})

// ---------------------------------------------------------------------------
// releaseDueGrants()
// ---------------------------------------------------------------------------

describe('releaseDueGrants()', () => {
  let db: InMemoryDatabase
  let accountId: string

  beforeEach(async () => {
    db = createInMemoryDatabase()
    accountId = await createAccount(db)
  })

  it('releases pending grants with releaseAt in the past', async () => {
    const pastRelease = new Date(Date.now() - 3_600_000)
    await insertGrant(db, {
      accountId,
      amount: 500,
      status: 'pending',
      releaseAt: pastRelease,
    })
    const result = await releaseDueGrants({ db, appId: APP_ID })
    expect(result.releasedCount).toBe(1)
    const grants = await db.transaction((tx) => tx.grants.listForAccount(APP_ID, accountId))
    expect(grants[0]?.status).toBe('released')
  })

  it('does not release pending grants with releaseAt in the future', async () => {
    const futureRelease = new Date(Date.now() + 24 * 3_600_000)
    await insertGrant(db, {
      accountId,
      amount: 500,
      status: 'pending',
      releaseAt: futureRelease,
    })
    const result = await releaseDueGrants({ db, appId: APP_ID })
    expect(result.releasedCount).toBe(0)
    const grants = await db.transaction((tx) => tx.grants.listForAccount(APP_ID, accountId))
    expect(grants[0]?.status).toBe('pending')
  })

  it('does not release frozen grants', async () => {
    const frozenAt = new Date(Date.now() - 3_600_000)
    const grant = await insertGrant(db, {
      accountId,
      amount: 500,
      status: 'frozen',
      frozenAt,
    })
    // Patch releaseAt on frozen grant
    const existing = db.store.grants.get(grant.id)
    if (existing) {
      db.store.grants.set(grant.id, { ...existing, releaseAt: frozenAt })
    }

    const result = await releaseDueGrants({ db, appId: APP_ID })
    expect(result.releasedCount).toBe(0)
  })
})

// ---------------------------------------------------------------------------
// completeVerification()
// ---------------------------------------------------------------------------

describe('completeVerification()', () => {
  let db: InMemoryDatabase
  let accountId: string

  beforeEach(async () => {
    db = createInMemoryDatabase()
    accountId = await createAccount(db)
  })

  it('transitions a pending step_up grant to released', async () => {
    const grant = await insertGrant(db, {
      accountId,
      amount: 1000,
      status: 'pending',
    })
    const result = await completeVerification({ db, grantId: grant.id })
    expect(result.released).toBe(true)
    expect(result.grant?.status).toBe('released')
  })

  it('does not modify an already released grant', async () => {
    const grant = await insertGrant(db, {
      accountId,
      amount: 1000,
      status: 'released',
    })
    const result = await completeVerification({ db, grantId: grant.id })
    expect(result.released).toBe(false)
  })

  it('allows guard after verification completes', async () => {
    const grant = await insertGrant(db, {
      accountId,
      amount: 1000,
      status: 'pending',
    })
    // Before verification - guard rejects
    const before = await guard({ db, appId: APP_ID, accountId, benefitType: 'credits', cost: 10 })
    expect(before.allowed).toBe(false)

    // Complete verification
    await completeVerification({ db, grantId: grant.id })

    // After verification - guard allows
    const after = await guard({ db, appId: APP_ID, accountId, benefitType: 'credits', cost: 10 })
    expect(after.allowed).toBe(true)
  })
})
