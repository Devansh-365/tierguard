import type {
  CreditPolicyEngine,
  DatabasePort,
  DecisionResponse,
  GrantPlan,
  GrantPlanInput,
  TierguardConfig,
  TierguardConfigInput,
} from '@tierguard/shared'
import { NodeCryptoHasher, ReasonCode, resolveConfig } from '@tierguard/shared'
import type { InMemoryDatabase } from '@tierguard/shared/testing'
import { createInMemoryDatabase, MAGIC_APP_ID, TEST_HMAC_SECRET } from '@tierguard/shared/testing'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { TierguardInstance } from './guard.js'
import { createTierguard } from './guard.js'
import { computeScore } from './scoring/scorer.js'
import { scoreToTier } from './scoring/tiers.js'

// ---------------------------------------------------------------------------
// Test helpers
// ---------------------------------------------------------------------------

const TEST_SECRET = TEST_HMAC_SECRET
const TEST_APP = MAGIC_APP_ID

const hasher = new NodeCryptoHasher([{ version: 1, secret: TEST_SECRET }])

/** Minimal credit policy for tests: grant 100 credits on allow, 50 on allow_reduced. */
const testCreditPolicy: CreditPolicyEngine = {
  planGrant(input: GrantPlanInput): GrantPlan {
    const base = {
      benefitType: input.benefitType,
      releaseAt: null,
      dailyCap: null,
      expiresAt: null,
      grantPeriod: input.grantPeriod,
      requiresVerification: null,
    } as const

    if (input.tier === 'allow') {
      return { ...base, amount: 100, status: 'released', modelTier: 'standard' }
    }
    if (input.tier === 'allow_reduced') {
      return { ...base, amount: 50, status: 'released', modelTier: 'reduced' }
    }
    if (input.tier === 'step_up') {
      return {
        ...base,
        amount: 25,
        status: 'pending',
        modelTier: 'cheapest',
        requiresVerification: 'otp',
      }
    }
    return { ...base, amount: 0, status: 'none', modelTier: 'cheapest' }
  },
}

function makeConfig(overrides: Partial<TierguardConfigInput> = {}): TierguardConfig {
  return resolveConfig({
    hmacSecret: TEST_SECRET,
    appId: TEST_APP,
    mode: 'enforce',
    ...overrides,
  })
}

function makeTg(
  db: DatabasePort,
  configOverrides: Partial<TierguardConfigInput> = {},
): TierguardInstance {
  return createTierguard({
    config: makeConfig(configOverrides),
    db,
    creditPolicy: testCreditPolicy,
    hasher,
  })
}

/** Pre-seed a signal in the in-memory store without going through evaluate(). */
function seedSignal(
  db: InMemoryDatabase,
  opts: {
    accountId: string
    signalType: string
    valueHash: string
    linkTier?: 'hard' | 'soft'
    confidence?: number
    linkable?: boolean
  },
): void {
  const id = `seed-${opts.accountId}-${opts.signalType}-${Date.now()}-${Math.random()}`
  // biome-ignore lint/suspicious/noExplicitAny: test helper casting to Signal
  db.store.signals.set(id, {
    id,
    appId: TEST_APP,
    accountId: opts.accountId,
    signalType: opts.signalType,
    valueHash: opts.valueHash,
    valueMeta: null,
    confidence: opts.confidence ?? 0.5,
    linkTier: opts.linkTier ?? 'soft',
    source: 'builtin',
    linkable: opts.linkable ?? true,
    hmacKeyVersion: 1,
    firstSeen: new Date(),
    lastSeen: new Date(),
    seenCount: 1,
  } as Parameters<typeof db.store.signals.set>[1])
}

/** Pre-seed an account in the in-memory store. */
function seedAccount(db: InMemoryDatabase, id: string): void {
  db.store.accounts.set(id, {
    id,
    appId: TEST_APP,
    externalId: `ext-${id}`,
    provider: null,
    providerSub: null,
    emailNormHash: `hash-email-${id}`,
    phoneHash: null,
    clusterId: null,
    status: 'active',
    riskScore: 0,
    riskTier: 'allow',
    hmacKeyVersion: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
  })
}

// ---------------------------------------------------------------------------
// Unit tests: scoreToTier
// ---------------------------------------------------------------------------

describe('scoreToTier', () => {
  it('maps score 0 to allow', () => {
    expect(scoreToTier(0)).toBe('allow')
  })
  it('maps score 39 to allow', () => {
    expect(scoreToTier(39)).toBe('allow')
  })
  it('maps score 40 to allow_reduced', () => {
    expect(scoreToTier(40)).toBe('allow_reduced')
  })
  it('maps score 59 to allow_reduced', () => {
    expect(scoreToTier(59)).toBe('allow_reduced')
  })
  it('maps score 60 to step_up', () => {
    expect(scoreToTier(60)).toBe('step_up')
  })
  it('maps score 79 to step_up', () => {
    expect(scoreToTier(79)).toBe('step_up')
  })
  it('maps score 80 to hold', () => {
    expect(scoreToTier(80)).toBe('hold')
  })
  it('maps score 89 to hold', () => {
    expect(scoreToTier(89)).toBe('hold')
  })
  it('maps score 90 to deny', () => {
    expect(scoreToTier(90)).toBe('deny')
  })
  it('maps score 100 to deny', () => {
    expect(scoreToTier(100)).toBe('deny')
  })
})

// ---------------------------------------------------------------------------
// Unit tests: computeScore
// ---------------------------------------------------------------------------

describe('computeScore', () => {
  it('scores 0 with no signals', () => {
    const out = computeScore({ signals: [], hasClusterAbuse: false })
    expect(out.finalScore).toBe(0)
    expect(out.reasons).toHaveLength(0)
  })

  it('scores non-linkable signal directly (botd_verdict)', () => {
    const out = computeScore({
      signals: [
        {
          signalType: 'botd_verdict',
          confidence: 0.7,
          linkable: false,
          linkTier: 'soft',
          category: 'BEHAVIOUR',
          totalSharingCount: 1,
        },
      ],
      hasClusterAbuse: false,
    })
    expect(out.rawScore).toBe(20) // 70 raw, capped at 20 (BEHAVIOUR cap)
    expect(out.reasons).toHaveLength(1)
    expect(out.reasons[0]?.code).toBe(ReasonCode.BOTD_AUTOMATION)
  })

  it('gives 0 points for linkable signal with no co-sharers (n=1)', () => {
    const out = computeScore({
      signals: [
        {
          signalType: 'device_cookie',
          confidence: 0.75,
          linkable: true,
          linkTier: 'soft',
          category: 'DEVICE',
          totalSharingCount: 1,
        },
      ],
      hasClusterAbuse: false,
    })
    expect(out.finalScore).toBe(0)
  })

  it('applies crowding decay for soft signal (n=2 -> p/sqrt(1) = p)', () => {
    const out = computeScore({
      signals: [
        {
          signalType: 'device_cookie',
          confidence: 0.75,
          linkable: true,
          linkTier: 'soft',
          category: 'DEVICE',
          totalSharingCount: 2,
        },
      ],
      hasClusterAbuse: false,
    })
    // 75 / sqrt(1) = 75, DEVICE capped at 30
    expect(out.rawScore).toBe(30)
    expect(out.reasons[0]?.code).toBe(ReasonCode.DEVICE_COOKIE_MATCH)
  })

  it('applies crowding decay for soft signal (n=5 -> p/sqrt(4) = p/2)', () => {
    const out = computeScore({
      signals: [
        {
          signalType: 'device_cookie',
          confidence: 0.75,
          linkable: true,
          linkTier: 'soft',
          category: 'DEVICE',
          totalSharingCount: 5,
        },
      ],
      hasClusterAbuse: false,
    })
    // 75 / sqrt(4) = 37.5, DEVICE capped at 30
    expect(out.rawScore).toBe(30)
  })

  describe('shared-browser floor', () => {
    const cookie = (n: number) => ({
      signalType: 'device_cookie' as const,
      confidence: 0.75,
      linkable: true,
      linkTier: 'hard' as const,
      category: 'DEVICE' as const,
      totalSharingCount: n,
    })

    it('leaves two accounts on one browser alone (shared family laptop)', () => {
      const out = computeScore({ signals: [cookie(2)], hasClusterAbuse: false })
      expect(out.finalScore).toBe(30)
      expect(out.reasons.map((r) => r.code)).not.toContain(ReasonCode.DEVICE_SHARED)
    })

    it('raises the third account on one browser to step-up', () => {
      const out = computeScore({ signals: [cookie(3)], hasClusterAbuse: false })
      expect(out.finalScore).toBe(60)
      const floor = out.reasons.find((r) => r.code === ReasonCode.DEVICE_SHARED)
      expect(floor?.points).toBe(30)
      expect(floor?.description).toBe('3 accounts signed up from this browser')
    })

    it('raises the fifth account on one browser to hold, and stays there', () => {
      expect(computeScore({ signals: [cookie(4)], hasClusterAbuse: false }).finalScore).toBe(60)
      expect(computeScore({ signals: [cookie(5)], hasClusterAbuse: false }).finalScore).toBe(80)
      expect(computeScore({ signals: [cookie(16)], hasClusterAbuse: false }).finalScore).toBe(80)
    })

    it('never lowers a score that is already higher', () => {
      const out = computeScore({
        signals: [
          cookie(3),
          {
            signalType: 'email_norm',
            confidence: 0.9,
            linkable: true,
            linkTier: 'hard',
            category: 'IDENTITY',
            totalSharingCount: 2,
          },
        ],
        hasClusterAbuse: false,
      })
      // IDENTITY 60 + DEVICE 30 = 90, above the step-up floor
      expect(out.finalScore).toBe(90)
      expect(out.reasons.map((r) => r.code)).not.toContain(ReasonCode.DEVICE_SHARED)
    })

    it('ignores the fingerprint, which identical devices share', () => {
      const out = computeScore({
        signals: [
          {
            signalType: 'fingerprint',
            confidence: 0.5,
            linkable: true,
            linkTier: 'soft',
            category: 'DEVICE',
            totalSharingCount: 8,
          },
        ],
        hasClusterAbuse: false,
      })
      expect(out.finalScore).toBeLessThan(40)
    })
  })

  it('no crowding decay for hard signals', () => {
    const out = computeScore({
      signals: [
        {
          signalType: 'email_norm',
          confidence: 0.9,
          linkable: true,
          linkTier: 'hard',
          category: 'IDENTITY',
          totalSharingCount: 10, // 9 others, still full points
        },
      ],
      hasClusterAbuse: false,
    })
    // 90 points from email_norm, IDENTITY capped at 60
    expect(out.rawScore).toBe(60)
    expect(out.finalScore).toBe(60)
    expect(out.hasIdentityLinkage).toBe(true)
  })

  it('linkage gate caps score at 60 when no IDENTITY or DEVICE linkage', () => {
    // Only network signals - no IDENTITY/DEVICE co-sharing
    const out = computeScore({
      signals: [
        // IP shared by 2 accounts: 15 / sqrt(1) = 15, NETWORK total 15
        {
          signalType: 'ip',
          confidence: 0.15,
          linkable: true,
          linkTier: 'soft',
          category: 'NETWORK',
          totalSharingCount: 2,
        },
        // ua_hash shared by 2 accounts: 5 / sqrt(1) = 5, NETWORK total 20 (capped at 20)
        {
          signalType: 'ua_hash',
          confidence: 0.05,
          linkable: true,
          linkTier: 'soft',
          category: 'NETWORK',
          totalSharingCount: 2,
        },
        // email_stem shared by 2: 30 / sqrt(1) = 30, EMAIL capped at 15
        {
          signalType: 'email_stem',
          confidence: 0.3,
          linkable: true,
          linkTier: 'soft',
          category: 'EMAIL',
          totalSharingCount: 2,
        },
        // ASN (non-linkable): direct 10 points, NETWORK already has 20 (capped), no extra
        {
          signalType: 'asn',
          confidence: 0.1,
          linkable: false,
          linkTier: 'soft',
          category: 'NETWORK',
          totalSharingCount: 1,
        },
      ],
      hasClusterAbuse: false,
    })
    // No IDENTITY or DEVICE linkage -> gate fires
    expect(out.hasIdentityLinkage).toBe(false)
    expect(out.hasDeviceLinkage).toBe(false)
    // Raw score = 15+5(NETWORK capped at 20) + 30(EMAIL capped at 15) = 20+15=35, below gate
    // Actually 15+5=20 for NETWORK. 30 for email_stem capped at 15. 10 for ASN but NETWORK already 20.
    // Raw = 20 + 15 = 35. Gate fires but 35 < 60, so finalScore = 35 (gate only caps if > 60)
    expect(out.finalScore).toBe(35)
  })

  it('linkage gate fires and caps at 60 when score exceeds 60 without linkage', () => {
    // Fabricate a scenario where soft signals combine to exceed 60 without identity/device linkage
    const out = computeScore({
      signals: [
        // Radar multi-account (non-linkable, IDENTITY but linkable=false): direct 85 points
        {
          signalType: 'radar_multi_account',
          confidence: 0.85,
          linkable: false,
          linkTier: 'soft',
          category: 'IDENTITY',
          totalSharingCount: 1,
        },
        // email_stem (soft, EMAIL, linkable, n=2): 30 pts, EMAIL cap 15
        {
          signalType: 'email_stem',
          confidence: 0.3,
          linkable: true,
          linkTier: 'soft',
          category: 'EMAIL',
          totalSharingCount: 2,
        },
      ],
      hasClusterAbuse: false,
    })
    // radar_multi_account: 85, capped at IDENTITY 60; email_stem: 30, capped at 15
    // rawScore = 60 + 15 = 75
    // No IDENTITY linkage (radar is non-linkable), no DEVICE linkage
    // Gate fires: finalScore = 60
    expect(out.rawScore).toBe(75)
    expect(out.finalScore).toBe(60)
  })

  it('cluster abuse adds bonus within IDENTITY cap', () => {
    const out = computeScore({
      signals: [
        {
          signalType: 'email_norm',
          confidence: 0.9,
          linkable: true,
          linkTier: 'hard',
          category: 'IDENTITY',
          totalSharingCount: 2,
        },
      ],
      hasClusterAbuse: true,
    })
    // email_norm: 90 -> IDENTITY capped at 60; abuse bonus: +20 -> 80, still capped at 60; no extra
    // bonus = 0 because IDENTITY already at cap
    const withoutAbuse = computeScore({
      signals:
        out.reasons.length > 0
          ? [
              {
                signalType: 'email_norm',
                confidence: 0.9,
                linkable: true,
                linkTier: 'hard',
                category: 'IDENTITY',
                totalSharingCount: 2,
              },
            ]
          : [],
      hasClusterAbuse: false,
    })
    // Both should have the same IDENTITY contribution (already at cap)
    expect(out.rawScore).toBe(withoutAbuse.rawScore)
  })

  it('cluster abuse adds bonus when IDENTITY has room', () => {
    const out = computeScore({
      signals: [
        // email_stem contributes 30 to IDENTITY... wait it's EMAIL category
        // Use phone which is IDENTITY and hard
        {
          signalType: 'phone',
          confidence: 0.85,
          linkable: true,
          linkTier: 'hard',
          category: 'IDENTITY',
          totalSharingCount: 2,
        },
      ],
      hasClusterAbuse: true,
    })
    // phone (n=2): 85 -> IDENTITY capped at 60 (85 > 60)
    // abuse: +20, but 60+20=80 > 60 cap, so bonus = 0
    // If we use a signal with smaller contribution: 30 -> IDENTITY=30, abuse adds +20 -> 50, bonus = 20
    const lowOut = computeScore({
      signals: [
        {
          signalType: 'email_stem',
          confidence: 0.3,
          linkable: true,
          linkTier: 'soft',
          category: 'EMAIL',
          totalSharingCount: 2,
        },
        {
          signalType: 'billing_name_postal',
          confidence: 0.45,
          linkable: true,
          linkTier: 'soft',
          category: 'PAYMENT',
          totalSharingCount: 2,
        },
      ],
      hasClusterAbuse: true,
    })
    // No IDENTITY signals, cluster abuse adds +20 to IDENTITY (from 0 -> 20)
    const withoutAbuse = computeScore({
      signals: [
        {
          signalType: 'email_stem',
          confidence: 0.3,
          linkable: true,
          linkTier: 'soft',
          category: 'EMAIL',
          totalSharingCount: 2,
        },
        {
          signalType: 'billing_name_postal',
          confidence: 0.45,
          linkable: true,
          linkTier: 'soft',
          category: 'PAYMENT',
          totalSharingCount: 2,
        },
      ],
      hasClusterAbuse: false,
    })
    expect(lowOut.rawScore).toBe(withoutAbuse.rawScore + 20)
    expect(lowOut.reasons.some((r) => r.code === ReasonCode.CLUSTER_ABUSE)).toBe(true)
  })

  it('all 5 tiers via pure scorer', () => {
    // allow: score = 0
    const allow = computeScore({ signals: [], hasClusterAbuse: false })
    expect(scoreToTier(allow.finalScore)).toBe('allow')

    // allow_reduced: soft signals, 40-59
    const allowReduced = computeScore({
      signals: [
        {
          signalType: 'device_cookie',
          confidence: 0.75,
          linkable: true,
          linkTier: 'soft',
          category: 'DEVICE',
          totalSharingCount: 2,
        },
        {
          signalType: 'email_stem',
          confidence: 0.3,
          linkable: true,
          linkTier: 'soft',
          category: 'EMAIL',
          totalSharingCount: 2,
        },
        {
          signalType: 'billing_name_postal',
          confidence: 0.45,
          linkable: true,
          linkTier: 'soft',
          category: 'PAYMENT',
          totalSharingCount: 2,
        },
      ],
      hasClusterAbuse: false,
    })
    // DEVICE=30(capped), EMAIL=30(cap15), PAYMENT=45(cap25), has DEVICE linkage
    // = 30 + 15 + 25 = 70 -> step_up, actually
    // Let me adjust: use small counts
    const ar2 = computeScore({
      signals: [
        {
          signalType: 'device_cookie',
          confidence: 0.75,
          linkable: true,
          linkTier: 'soft',
          category: 'DEVICE',
          totalSharingCount: 2,
        },
        {
          signalType: 'email_stem',
          confidence: 0.3,
          linkable: true,
          linkTier: 'soft',
          category: 'EMAIL',
          totalSharingCount: 2,
        },
      ],
      hasClusterAbuse: false,
    })
    // DEVICE=30(capped at 30), EMAIL=30(cap 15) = 45 -> allow_reduced
    expect(scoreToTier(ar2.finalScore)).toBe('allow_reduced')
    expect(ar2.finalScore).toBe(45)

    // step_up: email_norm hard match = 60
    const stepUp = computeScore({
      signals: [
        {
          signalType: 'email_norm',
          confidence: 0.9,
          linkable: true,
          linkTier: 'hard',
          category: 'IDENTITY',
          totalSharingCount: 2,
        },
      ],
      hasClusterAbuse: false,
    })
    expect(scoreToTier(stepUp.finalScore)).toBe('step_up')
    expect(stepUp.finalScore).toBe(60)

    // hold: email_norm(IDENTITY=60) + IP(NETWORK=15) + ua_hash(NETWORK=5) = 60+20=80
    const hold = computeScore({
      signals: [
        {
          signalType: 'email_norm',
          confidence: 0.9,
          linkable: true,
          linkTier: 'hard',
          category: 'IDENTITY',
          totalSharingCount: 2,
        },
        {
          signalType: 'ip',
          confidence: 0.15,
          linkable: true,
          linkTier: 'soft',
          category: 'NETWORK',
          totalSharingCount: 2,
        },
        {
          signalType: 'ua_hash',
          confidence: 0.05,
          linkable: true,
          linkTier: 'soft',
          category: 'NETWORK',
          totalSharingCount: 2,
        },
      ],
      hasClusterAbuse: false,
    })
    expect(scoreToTier(hold.finalScore)).toBe('hold')
    expect(hold.finalScore).toBe(80)

    // deny: email_norm(60) + device_cookie(30) = 90
    const deny = computeScore({
      signals: [
        {
          signalType: 'email_norm',
          confidence: 0.9,
          linkable: true,
          linkTier: 'hard',
          category: 'IDENTITY',
          totalSharingCount: 2,
        },
        {
          signalType: 'device_cookie',
          confidence: 0.75,
          linkable: true,
          linkTier: 'soft',
          category: 'DEVICE',
          totalSharingCount: 2,
        },
      ],
      hasClusterAbuse: false,
    })
    expect(scoreToTier(deny.finalScore)).toBe('deny')
    expect(deny.finalScore).toBe(90)
  })
})

// ---------------------------------------------------------------------------
// Integration tests: createTierguard with InMemoryDatabase
// ---------------------------------------------------------------------------

describe('createTierguard (single-phase)', () => {
  let db: InMemoryDatabase
  let tg: TierguardInstance

  beforeEach(() => {
    db = createInMemoryDatabase()
    tg = makeTg(db)
  })

  afterEach(() => {
    db.store.reset()
  })

  // --- allow tier ---
  it('returns allow for a fresh account with no signals', async () => {
    const response = await tg.evaluate({
      appId: TEST_APP,
      externalId: 'fresh-user-1',
    })
    expect(response.tier).toBe('allow')
    expect(response.error).toBeNull()
  })

  it('issues a grant on allow', async () => {
    const response = await tg.evaluate({
      appId: TEST_APP,
      externalId: 'fresh-user-2',
    })
    expect(response.grant).not.toBeNull()
    expect(response.grant?.amount).toBe(100)
  })

  // --- Jio student case: many accounts on one IP, no hard match ---
  it('Jio student case: allow tier when many accounts share one IP but no hard match', async () => {
    // Pre-seed 51 accounts sharing the same IP (exceeds fanOutCap of 50)
    const sharedIpHash = hasher.hash('192.0.2.100', 1)
    for (let i = 0; i < 51; i++) {
      seedAccount(db, `jio-acc-${i}`)
      seedSignal(db, {
        accountId: `jio-acc-${i}`,
        signalType: 'ip',
        valueHash: sharedIpHash,
        linkTier: 'soft',
        confidence: 0.15,
        linkable: true,
      })
    }

    // Evaluate a new account sharing the same IP
    const response = await tg.evaluate({
      appId: TEST_APP,
      externalId: 'jio-student-new',
      ipAddress: '192.0.2.100',
    })

    // Should be allow (crowding decay reduces IP contribution drastically)
    expect(response.tier).toBe('allow')
    expect(response.error).toBeNull()
  })

  // --- Six Gmail accounts on one laptop: device cookie is soft (no merge) ---
  it('sixth account on one browser: held for review and grouped by the device cookie', async () => {
    const deviceCookieHash = hasher.hash('shared-laptop-cookie-abc', 1)
    const fingerprintHash = hasher.hash('shared-laptop-fingerprint-abc', 1)
    const emailStemHash = hasher.hash('gmail+1', 1) // simulate similar email stems

    // Pre-seed 5 existing accounts sharing device_cookie + fingerprint + email_stem
    for (let i = 0; i < 5; i++) {
      seedAccount(db, `laptop-acc-${i}`)
      seedSignal(db, {
        accountId: `laptop-acc-${i}`,
        signalType: 'device_cookie',
        valueHash: deviceCookieHash,
        linkTier: 'soft',
        confidence: 0.75,
      })
      seedSignal(db, {
        accountId: `laptop-acc-${i}`,
        signalType: 'fingerprint',
        valueHash: fingerprintHash,
        linkTier: 'soft',
        confidence: 0.5,
      })
      seedSignal(db, {
        accountId: `laptop-acc-${i}`,
        signalType: 'email_stem',
        valueHash: emailStemHash,
        linkTier: 'soft',
        confidence: 0.3,
      })
    }

    // 6th account evaluates with the same signals + botd (to push score into step_up)
    const response = await tg.evaluate({
      appId: TEST_APP,
      externalId: 'gmail-acc-6',
      browserPayload: {
        deviceCookie: 'shared-laptop-cookie-abc',
        fingerprint: 'shared-laptop-fingerprint-abc',
      },
    })

    // The device cookie is a grouping clue: the new account joins the earlier five.
    const accounts = Array.from(db.store.accounts.values())
    const newAccount = accounts.find((a) => a.externalId === 'gmail-acc-6')
    expect(newAccount?.clusterId).toBeTruthy()

    // Device points stay capped at 30, but six accounts on one cookie hits the shared-browser
    // floor (DEVICE_SHARE_HOLD_AT = 5), so the account is held for review.
    expect(response.tier).toBe('hold')
    expect(response.score).toBe(80)
    expect(response.reasons.map((r) => r.code)).toContain(ReasonCode.DEVICE_SHARED)
    expect(response.error).toBeNull()
  })

  // --- Hard-signal merge ---
  it('hard signal merge: two accounts sharing email_norm are linked in a cluster', async () => {
    const sharedEmail = 'shared@example.com'

    // First account
    const r1 = await tg.evaluate({
      appId: TEST_APP,
      externalId: 'shared-email-acc-1',
      email: sharedEmail,
    })
    expect(r1.tier).toBe('allow') // first account: no co-sharers

    // Second account with same email
    const r2 = await tg.evaluate({
      appId: TEST_APP,
      externalId: 'shared-email-acc-2',
      email: sharedEmail,
    })

    // Second account should detect the linkage (IDENTITY linkage)
    // email_norm (n=2): 90 pts, IDENTITY capped at 60 -> tier = step_up
    expect(r2.tier).toBe('step_up')

    // Both accounts should be in the same cluster
    const accounts = Array.from(db.store.accounts.values()).filter(
      (a) => a.externalId === 'shared-email-acc-1' || a.externalId === 'shared-email-acc-2',
    )
    expect(accounts).toHaveLength(2)
    expect(accounts[0]?.clusterId).not.toBeNull()
    expect(accounts[0]?.clusterId).toBe(accounts[1]?.clusterId)
  })

  // --- Cluster cap: new joiner gets hold ---
  it('cluster cap: new joiner of oversized cluster gets hold', async () => {
    // Create a cluster at the cap (5 for this test)
    const capTg = makeTg(db, {
      scoring: { clusterCap: 2, burstRateLimit: 10, burstWindowSeconds: 60 },
    } as unknown as Partial<TierguardConfig>)

    // Actually rebuild tg with smaller cap
    db.store.reset()
    const smallCapDb = createInMemoryDatabase()
    const smallCapTg = makeTg(smallCapDb, {
      scoring: {
        clusterCap: 2,
        burstRateLimit: 10,
        burstWindowSeconds: 60,
        evaluateTimeoutMs: 200,
        hmacKeyVersion: 1,
      },
    })

    const sharedCard = 'card-fingerprint-shared-001'

    // Account 1
    await smallCapTg.evaluate({
      appId: TEST_APP,
      externalId: 'cap-acc-1',
      browserPayload: { deviceCookie: sharedCard },
    })

    // Account 2 (shares same device_cookie... but device_cookie is soft so no auto-cluster)
    // Use email_norm (hard) to trigger merge
    const sharedEmail = 'shared-cap@example.com'
    await smallCapTg.evaluate({ appId: TEST_APP, externalId: 'cap-acc-1b', email: sharedEmail })
    await smallCapTg.evaluate({ appId: TEST_APP, externalId: 'cap-acc-2', email: sharedEmail })
    // Now accounts 1b and 2 are in a cluster of size 2 (at cap)

    // Account 3 joins with same email -> cluster size 3 > cap 2 -> hold
    const r3 = await smallCapTg.evaluate({
      appId: TEST_APP,
      externalId: 'cap-acc-3',
      email: sharedEmail,
    })
    expect(r3.tier).toBe('hold')
    const r3Reason = r3.reasons.find((r) => r.code === ReasonCode.CLUSTER_OVERSIZED)
    expect(r3Reason).toBeTruthy()
  })

  // --- Cluster split ---
  it('cluster split: moves accounts to new cluster and unfreezes grants', async () => {
    // Set up a cluster of 2 accounts via hard signal
    const sharedEmail = 'split-test@example.com'
    const r1 = await tg.evaluate({ appId: TEST_APP, externalId: 'split-acc-1', email: sharedEmail })
    const r2 = await tg.evaluate({ appId: TEST_APP, externalId: 'split-acc-2', email: sharedEmail })

    // Find the accounts
    const accounts = Array.from(db.store.accounts.values())
    const acc1 = accounts.find((a) => a.externalId === 'split-acc-1')
    const acc2 = accounts.find((a) => a.externalId === 'split-acc-2')
    expect(acc1?.clusterId).not.toBeNull()

    // Freeze the grants manually
    if (acc1 && r1.grant) {
      db.store.grants.forEach((g, id) => {
        if (g.accountId === acc1.id && g.status === 'released') {
          db.store.grants.set(id, { ...g, status: 'frozen', frozenAt: new Date() })
        }
      })
    }

    if (!acc1) throw new Error('acc1 not found')
    if (!acc1.clusterId) throw new Error('acc1 has no clusterId')

    // Split acc1 out of the cluster
    const clusterId = acc1.clusterId
    const splitResult = await tg.splitCluster(clusterId, [acc1.id])

    expect(splitResult.newCluster).toBeTruthy()
    expect(splitResult.newCluster.id).not.toBe(clusterId)

    // acc1 should be in the new cluster
    const updatedAcc1 = db.store.accounts.get(acc1.id)
    expect(updatedAcc1?.clusterId).toBe(splitResult.newCluster.id)

    // Grants for acc1 should be unfrozen
    expect(splitResult.unfrozenGrantIds.length).toBeGreaterThan(0)
  })

  // --- Burst rate limit ---
  it('burst rate limit: 11th signup sharing same card fingerprint gets hold', async () => {
    // Use oauth_sub as a hard signal for burst testing (card_fingerprint not in builtin signals)
    // We'll use email_norm as a hard signal (available from EvaluateInput.email)
    const sharedEmail = 'burst-test@example.com'

    // First 10 accounts succeed normally
    const tgBurst = makeTg(createInMemoryDatabase(), {
      scoring: {
        burstRateLimit: 10,
        burstWindowSeconds: 60,
        clusterCap: 50,
        evaluateTimeoutMs: 200,
        hmacKeyVersion: 1,
      },
    })

    for (let i = 0; i < 10; i++) {
      await (
        tgBurst as unknown as {
          evaluate(i: {
            appId: string
            externalId: string
            email: string
          }): Promise<DecisionResponse>
        }
      ).evaluate({
        appId: TEST_APP,
        externalId: `burst-acc-${i}`,
        email: sharedEmail,
      })
    }

    // 11th account sharing same email_norm (hard signal) should trigger burst
    const response = await tg.evaluate({
      appId: TEST_APP,
      externalId: 'burst-acc-11',
      email: sharedEmail,
    })

    // The 11th account may get hold from cluster size OR burst rate limit
    // (10 previous accounts sharing same email_norm creates large cluster)
    // With cluster cap 50 we won't hit cluster cap, but burst fires at count >= 10
    // Note: burst count uses first_seen > now - window, all 10 were just inserted
    // So burst check for the 11th: countBurst returns 10 >= burstRateLimit(10) -> hold
    // However, tgBurst has its own db; tg shares db but hasn't had the 10 accounts
    // Let me use the same db for consistency:

    const burstDb = createInMemoryDatabase()
    const burstTg = makeTg(burstDb, {
      scoring: {
        burstRateLimit: 10,
        burstWindowSeconds: 60,
        clusterCap: 100,
        evaluateTimeoutMs: 200,
        hmacKeyVersion: 1,
      },
    })
    const burstEmail = 'burst-shared@example.com'
    for (let i = 0; i < 10; i++) {
      await burstTg.evaluate({ appId: TEST_APP, externalId: `burstb-acc-${i}`, email: burstEmail })
    }
    const burstResponse = await burstTg.evaluate({
      appId: TEST_APP,
      externalId: 'burstb-acc-10',
      email: burstEmail,
    })
    expect(burstResponse.tier).toBe('hold')
    const burstReason = burstResponse.reasons.find((r) => r.code === ReasonCode.BURST_RATE_LIMIT)
    expect(burstReason).toBeTruthy()
  })

  // --- Idempotent replay ---
  it('idempotent replay: same idempotencyKey returns same decision, no second grant', async () => {
    const idemKey = 'test-idempotency-key-001'
    const r1 = await tg.evaluate({
      appId: TEST_APP,
      externalId: 'idem-user-1',
      email: 'idem@example.com',
      idempotencyKey: idemKey,
    })
    expect(r1.tier).toBe('allow')

    const grantCountBefore = db.store.grants.size

    const r2 = await tg.evaluate({
      appId: TEST_APP,
      externalId: 'idem-user-1',
      email: 'idem@example.com',
      idempotencyKey: idemKey,
    })

    // Same decision returned
    expect(r2.decisionId).toBe(r1.decisionId)
    expect(r2.tier).toBe(r1.tier)

    // No new grant inserted
    expect(db.store.grants.size).toBe(grantCountBefore)
    // Replay response shows no grant
    expect(r2.grant).toBeNull()
  })

  // --- Shadow mode ---
  it('shadow mode: returns allow regardless of real tier, records real decision', async () => {
    // Evaluate with shadow mode
    const shadowDb = createInMemoryDatabase()
    const shadowTg = createTierguard({
      config: makeConfig({ mode: 'shadow' }),
      db: shadowDb,
      creditPolicy: testCreditPolicy,
      hasher,
    })

    // Set up a scenario that would normally be step_up
    const sharedEmail = 'shadow-shared@example.com'
    // Pre-seed another account with same email to ensure co-sharing
    seedAccount(shadowDb, 'shadow-seed-acc')
    seedSignal(shadowDb, {
      accountId: 'shadow-seed-acc',
      signalType: 'email_norm',
      valueHash: hasher.hash(sharedEmail.toLowerCase(), 1),
      linkTier: 'hard',
      confidence: 0.9,
    })

    const response = await shadowTg.evaluate({
      appId: TEST_APP,
      externalId: 'shadow-user',
      email: sharedEmail,
    })

    // Shadow mode always returns allow
    expect(response.tier).toBe('allow')
    expect(response.mode).toBe('shadow')
    expect(response.score).toBe(0) // score hidden in shadow mode

    // But the real decision is stored
    const decisions = Array.from(shadowDb.store.decisions.values())
    expect(decisions.length).toBeGreaterThan(0)
  })

  // --- Fail open ---
  it('fail open: returns allow when database transaction throws', async () => {
    const failingDb: DatabasePort = {
      async transaction() {
        throw new Error('Database connection lost')
      },
    }

    const failOpenTg = createTierguard({
      config: makeConfig({
        creditPolicy: {
          failureMode: 'open',
          clawbackHours: 48,
          defaultGrantAmount: 1000,
          currency: 'credits',
        },
      }),
      db: failingDb,
      creditPolicy: testCreditPolicy,
      hasher,
    })

    const response = await failOpenTg.evaluate({ appId: TEST_APP, externalId: 'fail-open-user' })
    expect(response.tier).toBe('allow')
    expect(response.error).not.toBeNull()
    expect(response.reasons[0]?.code).toBe(ReasonCode.SYSTEM_EVALUATION_FAILED)
  })

  // --- Fail closed ---
  it('fail closed: returns deny when database transaction throws', async () => {
    const failingDb: DatabasePort = {
      async transaction() {
        throw new Error('Database connection lost')
      },
    }

    const failClosedTg = createTierguard({
      config: makeConfig({
        creditPolicy: {
          failureMode: 'closed',
          clawbackHours: 48,
          defaultGrantAmount: 1000,
          currency: 'credits',
        },
      }),
      db: failingDb,
      creditPolicy: testCreditPolicy,
      hasher,
    })

    const response = await failClosedTg.evaluate({
      appId: TEST_APP,
      externalId: 'fail-closed-user',
    })
    expect(response.tier).toBe('deny')
    expect(response.error).not.toBeNull()
  })

  // --- DecisionResponse helpers ---
  it('isAllowed / isReduced / isStepUp / isHeld / isDenied helpers', async () => {
    const { isAllowed, isReduced, isStepUp, isHeld, isDenied, isErrored } = await import(
      './index.js'
    )
    const allowResp = await tg.evaluate({ appId: TEST_APP, externalId: 'helper-test-1' })
    expect(isAllowed(allowResp)).toBe(true)
    expect(isReduced(allowResp)).toBe(false)
    expect(isStepUp(allowResp)).toBe(false)
    expect(isHeld(allowResp)).toBe(false)
    expect(isDenied(allowResp)).toBe(false)
    expect(isErrored(allowResp)).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// Challenge token tests
// ---------------------------------------------------------------------------

describe('challenge tokens', () => {
  let db: InMemoryDatabase
  let tg: TierguardInstance

  beforeEach(() => {
    db = createInMemoryDatabase()
    tg = makeTg(db)
  })

  it('issues and verifies a challenge token', async () => {
    const token = await tg.issueChallenge(TEST_APP)
    expect(token).toMatch(/^tgch_v1\./)

    const result = await tg.verifyChallenge(token, TEST_APP)
    expect(result.valid).toBe(true)
  })

  it('rejects an expired challenge token', async () => {
    // Issue a token and manually expire it
    const token = await tg.issueChallenge(TEST_APP)

    // Expire the token in the store
    db.store.challengeTokens.forEach((ct, id) => {
      if (ct.token === token) {
        db.store.challengeTokens.set(id, {
          ...ct,
          expiresAt: new Date(Date.now() - 1000),
        })
      }
    })

    const result = await tg.verifyChallenge(token, TEST_APP)
    expect(result.valid).toBe(false)
    expect(result.reason).toBe('expired')
  })

  it('rejects a malformed challenge token', async () => {
    const result = await tg.verifyChallenge('not-a-valid-token', TEST_APP)
    expect(result.valid).toBe(false)
    expect(result.reason).toBe('invalid_format')
  })

  it('rejects a challenge token with tampered HMAC', async () => {
    const token = await tg.issueChallenge(TEST_APP)
    const parts = token.split('.')
    const tampered = `${parts[0]}.${parts[1]}.tampered-hmac-value`

    // The tampered token won't be found in DB (token is the full string key)
    const result = await tg.verifyChallenge(tampered, TEST_APP)
    expect(result.valid).toBe(false)
  })

  it('rejects challenge replay: second verify throws CHALLENGE_TOKEN_REPLAYED', async () => {
    const { ErrorCode, TierguardError } = await import('@tierguard/shared')
    const token = await tg.issueChallenge(TEST_APP)

    // First verify succeeds
    const r1 = await tg.verifyChallenge(token, TEST_APP)
    expect(r1.valid).toBe(true)

    // Second verify throws replay error
    await expect(tg.verifyChallenge(token, TEST_APP)).rejects.toThrow()
    try {
      await tg.verifyChallenge(token, TEST_APP)
    } catch (err) {
      expect(err instanceof TierguardError).toBe(true)
      if (err instanceof TierguardError) {
        expect(err.code).toBe(ErrorCode.CHALLENGE_TOKEN_REPLAYED)
      }
    }
  })
})

// ---------------------------------------------------------------------------
// Two-phase evaluate
// ---------------------------------------------------------------------------

describe('twoPhase evaluate', () => {
  it('phase 1 returns a decision immediately and enqueues a job', async () => {
    const db = createInMemoryDatabase()
    const twoPhTg = createTierguard({
      config: makeConfig({ twoPhase: true }),
      db,
      creditPolicy: testCreditPolicy,
      hasher,
    })

    const response = await twoPhTg.evaluate({
      appId: TEST_APP,
      externalId: 'twophase-user-1',
      email: 'twophase@example.com',
      ipAddress: '192.0.2.1',
    })

    expect(response).toBeTruthy()
    expect(response.phase).toBe('sync')

    // A job should be enqueued for phase 2
    expect(db.store.asyncJobs.size).toBe(1)
    const job = Array.from(db.store.asyncJobs.values())[0]!
    expect(job.jobType).toBe('enrich_signals')
  })
})

// ---------------------------------------------------------------------------
// recheckMerges
// ---------------------------------------------------------------------------

describe('recheckMerges', () => {
  it('processes pending merge log entries', async () => {
    const db = createInMemoryDatabase()
    const tg2 = makeTg(db)

    // Insert a pending merge log entry
    db.store.mergeLog.set('merge-1', {
      id: 'merge-1',
      appId: TEST_APP,
      clusterA: 'cluster-a',
      clusterB: 'cluster-b',
      mergedInto: 'cluster-a',
      triggerSignal: 'email_norm',
      mergedAt: new Date(Date.now() - 5 * 60 * 1000), // 5 minutes ago (within 15m window)
      recheckedAt: null,
    })

    const count = await tg2.recheckMerges()
    expect(count).toBe(1)

    // Should be marked as rechecked
    const entry = db.store.mergeLog.get('merge-1')
    expect(entry?.recheckedAt).not.toBeNull()
  })
})
