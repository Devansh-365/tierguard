import type {
  AsyncJob,
  CreditPolicyEngine,
  DatabasePort,
  DecisionResponse,
  DecisionTier,
  EvaluateInput,
  HashingPort,
  InsertDecisionData,
  InsertGrantData,
  RawSignalInput,
  SignalSourcePort,
  TierguardConfig,
  Tx,
  UpsertSignalData,
} from '@tierguard/shared'
import {
  HARD_SIGNAL_TYPES,
  normalizeEmail,
  normalizePhone,
  ReasonCode,
  SCORING_MODEL_VERSION,
  SIGNAL_CATALOGUE_MAP,
  stableId,
} from '@tierguard/shared'
import type { SignalScore } from '../scoring/scorer.js'
import { computeScore } from '../scoring/scorer.js'
import { scoreToTier } from '../scoring/tiers.js'
import { buildBuiltinSignals } from './build-signals.js'
import { checkBurst } from './burst.js'

type Trigger = 'signup' | 'benefit_claim' | 'manual'

interface Phase2JobPayload {
  appId: string
  accountId: string
  decisionId: string
  softSignals: Array<{
    signalType: string
    valueHash: string
    confidence: number
    linkTier: 'hard' | 'soft'
    source: string
    linkable: boolean
    valueMeta?: Record<string, unknown> | null
    hmacKeyVersion: number
  }>
}

/**
 * Phase 1 of two-phase evaluation (opt-in, twoPhase: true in config).
 *
 * Processes only hard signals and uses the account's precomputed risk_score.
 * Enqueues a job for phase 2 (soft signal enrichment and full rescore).
 * Returns a preliminary decision immediately (< 30ms p99 target).
 */
export async function evaluateTwoPhase(
  evaluateInput: EvaluateInput,
  options: {
    config: TierguardConfig
    db: DatabasePort
    creditPolicy: CreditPolicyEngine
    hasher: HashingPort
    signalSources?: SignalSourcePort[]
    trigger?: Trigger
  },
): Promise<DecisionResponse> {
  const startTime = Date.now()
  const { config, db, creditPolicy, hasher, signalSources = [], trigger = 'signup' } = options
  const appId = evaluateInput.appId ?? config.appId
  const mode = config.mode

  // Build all signals then filter to hard-only for phase 1
  const builtinRaw = buildBuiltinSignals(evaluateInput)
  const sourceRaw: RawSignalInput[] = []
  for (const source of signalSources) {
    try {
      const signals = await source.collectSignals({
        appId,
        accountId: '',
        ipAddress: evaluateInput.ipAddress ?? null,
        email: evaluateInput.email ?? null,
        phone: evaluateInput.phone ?? null,
        userAgent: evaluateInput.userAgent ?? null,
        browserPayload: evaluateInput.browserPayload ?? null,
        extra: evaluateInput.extra ?? null,
      })
      sourceRaw.push(...signals)
    } catch {
      // Signal sources must not throw
    }
  }

  const allRaw = [...builtinRaw, ...sourceRaw]
  const keyVersion = hasher.activeKeyVersion

  // Separate hard and soft signals
  const hardRaw = allRaw.filter(
    (r) => HARD_SIGNAL_TYPES.has(r.signalType) || (r.linkTier ?? 'soft') === 'hard',
  )
  const softRaw = allRaw.filter(
    (r) => !HARD_SIGNAL_TYPES.has(r.signalType) && (r.linkTier ?? 'soft') !== 'hard',
  )

  const normalizedEmail = evaluateInput.email ? normalizeEmail(evaluateInput.email) : null
  const normalizedPhone = evaluateInput.phone ? normalizePhone(evaluateInput.phone) : null
  const emailNormHash = hasher.hash(
    normalizedEmail ?? `NO_EMAIL:${appId}:${evaluateInput.externalId}`,
    keyVersion,
  )
  const phoneHash = normalizedPhone ? hasher.hash(normalizedPhone, keyVersion) : null

  // Pre-hash hard signals
  const hashedHard = hardRaw.map((raw) => ({
    raw,
    valueHash: hasher.hash(raw.rawValue, keyVersion),
    signalType: raw.signalType,
  }))

  // Pre-hash soft signals for the job payload (no raw values stored)
  const hashedSoft = softRaw.map((raw) => {
    const entry = SIGNAL_CATALOGUE_MAP.get(raw.signalType)
    return {
      signalType: raw.signalType,
      valueHash: hasher.hash(raw.rawValue, keyVersion),
      confidence: raw.confidence ?? entry?.confidence ?? 0.5,
      linkTier: (raw.linkTier ?? entry?.linkTier ?? 'soft') as 'hard' | 'soft',
      source: raw.source ?? 'builtin',
      linkable: raw.linkable ?? entry?.linkable ?? true,
      valueMeta: raw.valueMeta ?? null,
      hmacKeyVersion: keyVersion,
    }
  })

  try {
    const result = await db.transaction(async (tx) => {
      // Idempotency replay
      if (evaluateInput.idempotencyKey) {
        const existing = await tx.decisions.findByIdempotencyKey(
          appId,
          evaluateInput.idempotencyKey,
        )
        if (existing) {
          return {
            decisionId: existing.id,
            accountId: existing.accountId,
            tier: existing.decision,
            score: existing.finalScore,
            reasons: existing.reasons,
            phase: existing.phase,
            evaluationDurationMs: Date.now() - startTime,
            mode: existing.mode,
            grant: null,
            error: null,
          } satisfies DecisionResponse
        }
      }

      // Burst check on hard signals
      const burstResult = await checkBurst(
        tx,
        appId,
        hashedHard.map((s) => ({ signalType: s.signalType, valueHash: s.valueHash })),
        config.scoring.burstRateLimit,
        config.scoring.burstWindowSeconds,
      )

      // Shadow mode never blocks: a burst only shows up in the recorded verdict.
      const shadowBurst = burstResult.fired && mode === 'shadow'
      if (burstResult.fired && mode === 'enforce') {
        const account = await tx.accounts.upsert({
          appId,
          externalId: evaluateInput.externalId,
          provider: evaluateInput.provider ?? null,
          providerSub: evaluateInput.providerSub ?? null,
          emailNormHash,
          phoneHash: phoneHash ?? undefined,
          hmacKeyVersion: keyVersion,
        })
        const decisionData: InsertDecisionData = {
          appId,
          accountId: account.id,
          trigger,
          phase: 'sync',
          decision: 'hold',
          scoringModelVersion: SCORING_MODEL_VERSION,
          reasons: [burstResult.reason!],
          rawScore: 0,
          finalScore: 0,
          mode,
          idempotencyKey: evaluateInput.idempotencyKey ?? null,
          durationMs: Date.now() - startTime,
        }
        const decision = await tx.decisions.insert(decisionData)
        return {
          decisionId: decision.id,
          accountId: account.id,
          tier: 'hold',
          score: 0,
          reasons: [burstResult.reason!],
          phase: 'sync',
          evaluationDurationMs: Date.now() - startTime,
          mode,
          grant: null,
          error: null,
        } satisfies DecisionResponse
      }

      // Upsert account
      const account = await tx.accounts.upsert({
        appId,
        externalId: evaluateInput.externalId,
        provider: evaluateInput.provider ?? null,
        providerSub: evaluateInput.providerSub ?? null,
        emailNormHash,
        phoneHash: phoneHash ?? undefined,
        hmacKeyVersion: keyVersion,
      })

      // Advisory locks on hard signals in sorted order
      const sortedHard = [...hashedHard].sort((a, b) =>
        stableId(a.signalType, a.valueHash).localeCompare(stableId(b.signalType, b.valueHash)),
      )
      for (const sig of sortedHard) {
        await tx.locks.hardSignal(appId, stableId(sig.signalType, sig.valueHash))
      }

      // Upsert hard signals only
      const hardSignalScores: SignalScore[] = []
      for (const { raw, valueHash, signalType } of hashedHard) {
        const entry = SIGNAL_CATALOGUE_MAP.get(signalType)
        const signalData: UpsertSignalData = {
          appId,
          accountId: account.id,
          signalType,
          valueHash,
          valueMeta: raw.valueMeta ?? null,
          confidence: raw.confidence ?? entry?.confidence ?? 0.5,
          linkTier: 'hard',
          source: raw.source ?? 'builtin',
          linkable: raw.linkable ?? true,
          hmacKeyVersion: keyVersion,
        }
        await tx.signals.upsert(signalData)
        const fanOutCap = entry?.fanOutCap ?? 10
        const coSharers = await tx.signals.findCoSharing(
          appId,
          signalType,
          valueHash,
          fanOutCap + 1,
        )
        hardSignalScores.push({
          signalType,
          confidence: signalData.confidence,
          linkable: true,
          linkTier: 'hard',
          category: entry?.category ?? 'IDENTITY',
          totalSharingCount: coSharers.length,
        })
      }

      // Phase 1 score: use precomputed risk_score + hard signal contributions
      const hardScorerOutput = computeScore({ signals: hardSignalScores, hasClusterAbuse: false })
      // Take the stronger of the precomputed (soft) score and the fresh hard-signal score.
      // Averaging halved every hard match on a new account, whose precomputed score is 0.
      const precomputed = account.riskScore
      const phase1Score = Math.min(100, Math.max(precomputed, hardScorerOutput.finalScore))
      const tier: DecisionTier = shadowBurst ? 'hold' : scoreToTier(phase1Score)
      const phase1Reasons =
        shadowBurst && burstResult.reason
          ? [burstResult.reason, ...hardScorerOutput.reasons]
          : hardScorerOutput.reasons
      // Shadow mode records the real tier but grants and answers as if the account were allowed.
      const actedTier: DecisionTier = mode === 'shadow' ? 'allow' : tier

      const grantPeriod = (() => {
        const n = new Date()
        return `${n.getUTCFullYear()}-${String(n.getUTCMonth() + 1).padStart(2, '0')}`
      })()

      const grantPlan = creditPolicy.planGrant({
        appId,
        accountId: account.id,
        tier: actedTier,
        score: mode === 'shadow' ? 0 : phase1Score,
        reasons:
          mode === 'shadow' ? [] : (hardScorerOutput.reasons as typeof hardScorerOutput.reasons),
        benefitType: 'credits',
        grantPeriod,
        now: new Date(),
      })

      const decisionData: InsertDecisionData = {
        appId,
        accountId: account.id,
        trigger,
        phase: 'sync',
        decision: tier,
        scoringModelVersion: SCORING_MODEL_VERSION,
        reasons: [...phase1Reasons],
        rawScore: hardScorerOutput.rawScore,
        finalScore: phase1Score,
        mode,
        idempotencyKey: evaluateInput.idempotencyKey ?? null,
        durationMs: Date.now() - startTime,
      }
      const decision = await tx.decisions.insert(decisionData)

      let grantSummary = null
      if (grantPlan.status !== 'none' && grantPlan.amount > 0) {
        const grantData: InsertGrantData = {
          appId,
          accountId: account.id,
          benefitType: grantPlan.benefitType,
          grantPeriod: grantPlan.grantPeriod ?? undefined,
          amount: grantPlan.amount,
          currency: 'credits',
          dailyCap: grantPlan.dailyCap ?? undefined,
          modelTier: grantPlan.modelTier,
          expiresAt: grantPlan.expiresAt ?? undefined,
          decisionId: decision.id,
          releaseAt: grantPlan.releaseAt ?? undefined,
        }
        const { grant, isNew } = await tx.grants.insert(grantData)
        if (grantPlan.status === 'released' && isNew) {
          await tx.grants.setStatus(grant.id, 'released')
        }
        grantSummary = {
          grantId: grant.id,
          amount: grant.amount,
          benefitType: grant.benefitType,
          status: grantPlan.status === 'released' ? 'released' : grant.status,
          isNew,
        }
      }

      // Enqueue phase 2 job
      const phase2Payload: Phase2JobPayload = {
        appId,
        accountId: account.id,
        decisionId: decision.id,
        softSignals: hashedSoft,
      }
      await tx.asyncJobs.enqueue({
        appId,
        jobType: 'enrich_signals',
        payload: phase2Payload as unknown as Record<string, unknown>,
      })

      const shadow = mode === 'shadow'
      return {
        decisionId: decision.id,
        accountId: account.id,
        tier: actedTier,
        score: shadow ? 0 : phase1Score,
        reasons: shadow ? [] : hardScorerOutput.reasons,
        phase: 'sync',
        evaluationDurationMs: Date.now() - startTime,
        mode,
        grant: grantSummary,
        error: null,
        shadow: shadow ? { tier, score: phase1Score, reasons: phase1Reasons } : null,
      } satisfies DecisionResponse
    })

    return result
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    if (config.creditPolicy.failureMode === 'closed') {
      return {
        decisionId: `failclosed-${Date.now()}`,
        accountId: null,
        tier: 'deny',
        score: 100,
        reasons: [
          {
            code: ReasonCode.SYSTEM_EVALUATION_FAILED,
            category: 'SYSTEM',
            points: 0,
            description: msg,
          },
        ],
        phase: 'sync',
        evaluationDurationMs: Date.now() - startTime,
        mode: 'enforce',
        grant: null,
        error: msg,
      }
    }
    return {
      decisionId: `failopen-${Date.now()}`,
      accountId: null,
      tier: 'allow',
      score: 0,
      reasons: [
        {
          code: ReasonCode.SYSTEM_EVALUATION_FAILED,
          category: 'SYSTEM',
          points: 0,
          description: msg,
        },
      ],
      phase: 'sync',
      evaluationDurationMs: Date.now() - startTime,
      mode: 'enforce',
      grant: null,
      error: msg,
    }
  }
}

/**
 * Tier ordering for grant action comparisons in phase 2.
 * Higher rank = higher risk (stricter decision).
 */
const TIER_RANK: Record<DecisionTier, number> = {
  allow: 0,
  allow_reduced: 1,
  step_up: 2,
  hold: 3,
  deny: 4,
}

/**
 * Phase 2 handler: called by the queue worker with the enqueued job.
 *
 * Processes soft signals, runs full scoring with real co-sharing counts for
 * all signals (fixing the previous bug where hard signals used totalSharingCount=1),
 * updates the account's precomputed risk_score, records an async_rescore decision,
 * and applies the verdict to the account's grant in enforce mode.
 *
 * Enforce mode: if the new tier is stricter than phase 1, freeze the grant;
 * if the new tier is better (allow/allow_reduced) and the grant is pending,
 * release it immediately.
 *
 * Shadow mode: record the real verdict but never touch grants.
 *
 * Idempotent: a second call for the same phase-1 decisionId is a no-op.
 */
export async function runPhase2(
  job: AsyncJob,
  options: {
    config: TierguardConfig
    db: DatabasePort
    creditPolicy: CreditPolicyEngine
  },
): Promise<void> {
  const { config, db } = options
  const payload = job.payload as unknown as Phase2JobPayload

  if (!payload.appId || !payload.accountId) return

  await db.transaction(async (tx: Tx) => {
    // Idempotency: skip if this phase-1 decision was already rescored
    const idempotencyKey = `phase2:${payload.decisionId}`
    const existingRescore = await tx.decisions.findByIdempotencyKey(payload.appId, idempotencyKey)
    if (existingRescore) {
      await tx.asyncJobs.updateStatus(job.id, 'completed')
      return
    }

    const account = await tx.accounts.getById(payload.accountId)
    if (!account) return

    // Upsert soft signals and compute soft signal scores with real co-sharing counts
    const softScores: SignalScore[] = []
    for (const sig of payload.softSignals) {
      const signalType = sig.signalType as Parameters<typeof tx.signals.upsert>[0]['signalType']
      const entry = SIGNAL_CATALOGUE_MAP.get(signalType)
      const signalData: UpsertSignalData = {
        appId: payload.appId,
        accountId: payload.accountId,
        signalType,
        valueHash: sig.valueHash,
        valueMeta: sig.valueMeta ?? null,
        confidence: sig.confidence,
        linkTier: sig.linkTier,
        source: sig.source as 'builtin' | 'stripe_radar' | 'stytch_dfp' | 'manual',
        linkable: sig.linkable,
        hmacKeyVersion: sig.hmacKeyVersion,
      }
      await tx.signals.upsert(signalData)

      if (sig.linkable) {
        const fanOutCap = entry?.fanOutCap ?? 20
        const coSharers = await tx.signals.findCoSharing(
          payload.appId,
          signalType,
          sig.valueHash,
          fanOutCap + 1,
        )
        softScores.push({
          signalType,
          confidence: sig.confidence,
          linkable: true,
          linkTier: sig.linkTier,
          category: entry?.category ?? 'NETWORK',
          totalSharingCount: coSharers.length,
        })
      } else {
        softScores.push({
          signalType,
          confidence: sig.confidence,
          linkable: false,
          linkTier: sig.linkTier,
          category: entry?.category ?? 'NETWORK',
          totalSharingCount: 1,
        })
      }
    }

    // Combine with existing hard signals; query real co-sharing counts for each
    // (previously these were hardcoded to 1, causing phase 2 to under-score hard-signal farms)
    const hardSignals = await tx.signals.getByAccount(payload.accountId)
    const hardScores: SignalScore[] = []
    for (const s of hardSignals.filter((sig) => sig.linkTier === 'hard')) {
      const entry = SIGNAL_CATALOGUE_MAP.get(s.signalType)
      let totalSharingCount = 1
      if (s.linkable) {
        const fanOutCap = entry?.fanOutCap ?? 10
        const coSharers = await tx.signals.findCoSharing(
          payload.appId,
          s.signalType,
          s.valueHash,
          fanOutCap + 1,
        )
        totalSharingCount = coSharers.length
      }
      hardScores.push({
        signalType: s.signalType,
        confidence: s.confidence,
        linkable: s.linkable,
        linkTier: 'hard' as const,
        category: entry?.category ?? 'IDENTITY',
        totalSharingCount,
      })
    }

    const allScores = [...hardScores, ...softScores]

    // Check cluster abuse (3+ cluster members = cluster abuse bonus in scorer)
    let hasClusterAbuseFlag = false
    if (account.clusterId) {
      const cluster = await tx.clusters.getById(account.clusterId)
      hasClusterAbuseFlag = (cluster?.memberCount ?? 0) >= 3
    }

    const scorerOutput = computeScore({ signals: allScores, hasClusterAbuse: hasClusterAbuseFlag })
    const tier = scoreToTier(scorerOutput.finalScore)

    // Update precomputed score
    await tx.accounts.updateRiskScore(payload.accountId, scorerOutput.finalScore, tier)

    // Always record the async_rescore decision; idempotencyKey prevents double-write
    await tx.decisions.insert({
      appId: payload.appId,
      accountId: payload.accountId,
      trigger: 'async_rescore',
      phase: 'async',
      decision: tier,
      scoringModelVersion: SCORING_MODEL_VERSION,
      reasons: [...scorerOutput.reasons],
      rawScore: scorerOutput.rawScore,
      finalScore: scorerOutput.finalScore,
      mode: config.mode,
      idempotencyKey,
      durationMs: 0,
    })

    // Apply grant actions in enforce mode only; shadow mode never touches grants
    if (config.mode === 'enforce') {
      const phase1Decision = await tx.decisions.getById(payload.decisionId)
      if (phase1Decision) {
        const newRank = TIER_RANK[tier]
        const phase1Rank = TIER_RANK[phase1Decision.decision]

        const grants = await tx.grants.listForAccount(payload.appId, payload.accountId)
        const phase1Grant = grants.find((g) => g.decisionId === payload.decisionId) ?? null

        if (phase1Grant) {
          if (newRank > phase1Rank) {
            // Phase 2 is stricter. Match single-phase: step_up and hold keep credits pending
            // (an OTP, card check or human review can still release them), deny freezes them.
            if (tier === 'deny') {
              if (phase1Grant.status === 'released' || phase1Grant.status === 'pending') {
                await tx.grants.setStatus(phase1Grant.id, 'frozen')
              }
            } else if (newRank >= TIER_RANK.step_up && phase1Grant.status === 'released') {
              await tx.grants.setStatus(phase1Grant.id, 'pending')
            }
          } else if (newRank < TIER_RANK.step_up && phase1Grant.status === 'pending') {
            // Phase 2 cleared the account; release the pending grant immediately
            await tx.grants.setStatus(phase1Grant.id, 'released')
          }
        }
      }
    }

    await tx.asyncJobs.updateStatus(job.id, 'completed')
  })
}
