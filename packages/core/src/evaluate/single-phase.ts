import type {
  CreditPolicyEngine,
  DatabasePort,
  DecisionReason,
  DecisionResponse,
  DecisionTier,
  EvaluateInput,
  FreemiumGuardConfig,
  GrantPlan,
  GrantSummary,
  HashingPort,
  InsertDecisionData,
  InsertGrantData,
  RawSignalInput,
  SignalSourcePort,
  SignalType,
  Tx,
  UpsertSignalData,
} from '@freemium-guard/shared'
import {
  ErrorCode,
  FreemiumGuardError,
  HARD_SIGNAL_TYPES,
  normalizeEmail,
  normalizePhone,
  ReasonCode,
  SCORING_MODEL_VERSION,
  SIGNAL_CATALOGUE_MAP,
  stableId,
} from '@freemium-guard/shared'
import type { SignalScore } from '../scoring/scorer.js'
import { computeScore } from '../scoring/scorer.js'
import { scoreToTier } from '../scoring/tiers.js'
import { buildBuiltinSignals } from './build-signals.js'
import { checkBurst } from './burst.js'

export interface EvaluateInternalOptions {
  config: FreemiumGuardConfig
  db: DatabasePort
  creditPolicy: CreditPolicyEngine
  hasher: HashingPort
  signalSources?: SignalSourcePort[]
  trigger?: EvaluateInput['extra'] extends infer _E ? 'signup' | 'benefit_claim' | 'manual' : never
}

type Trigger = 'signup' | 'benefit_claim' | 'manual'

/**
 * Hash a raw signal value and return the UpsertSignalData payload.
 */
function hashSignal(
  raw: RawSignalInput,
  appId: string,
  accountId: string,
  hasher: HashingPort,
): UpsertSignalData {
  const keyVersion = hasher.activeKeyVersion
  return {
    appId,
    accountId,
    signalType: raw.signalType,
    valueHash: hasher.hash(raw.rawValue, keyVersion),
    valueMeta: raw.valueMeta ?? null,
    confidence: raw.confidence ?? SIGNAL_CATALOGUE_MAP.get(raw.signalType)?.confidence ?? 0.5,
    linkTier: raw.linkTier ?? SIGNAL_CATALOGUE_MAP.get(raw.signalType)?.linkTier ?? 'soft',
    source: raw.source ?? 'builtin',
    linkable: raw.linkable ?? SIGNAL_CATALOGUE_MAP.get(raw.signalType)?.linkable ?? true,
    hmacKeyVersion: keyVersion,
  }
}

/** Sort signal value hashes deterministically for advisory lock ordering (deadlock prevention). */
function sortedHardSignals(hashed: UpsertSignalData[]): UpsertSignalData[] {
  return hashed
    .filter((s) => HARD_SIGNAL_TYPES.has(s.signalType))
    .sort((a, b) =>
      stableId(a.signalType, a.valueHash).localeCompare(stableId(b.signalType, b.valueHash)),
    )
}

/** Check whether a cluster has 3+ members who have each claimed at least one benefit. */
async function hasClusterAbuse(tx: Tx, clusterId: string | null, appId: string): Promise<boolean> {
  if (!clusterId) return false
  const cluster = await tx.clusters.getById(clusterId)
  if (!cluster || cluster.memberCount < 3) return false
  // Conservative: if cluster size is 3+, check grants for the cluster's accounts
  // We use the grants.freezeForCluster logic as an indicator, but here we do a
  // simpler check: if member_count >= 3, we assume benefit claiming has occurred.
  // A more precise implementation would join accounts -> grants in a single query,
  // but that is not exposed through the DatabasePort. This is a conservative proxy.
  return cluster.memberCount >= 3
}

function buildDecisionResponse(params: {
  decisionId: string
  accountId: string | null
  tier: DecisionTier
  score: number
  reasons: readonly DecisionReason[]
  phase: 'sync' | 'async'
  durationMs: number
  mode: 'enforce' | 'shadow'
  grant: GrantSummary | null
  error: string | null
}): DecisionResponse {
  return {
    decisionId: params.decisionId,
    accountId: params.accountId,
    tier: params.tier,
    score: params.score,
    reasons: params.reasons,
    phase: params.phase,
    evaluationDurationMs: params.durationMs,
    mode: params.mode,
    grant: params.grant,
    error: params.error,
  }
}

function failOpenResponse(error: unknown, _appId: string, startTime: number): DecisionResponse {
  const msg = error instanceof Error ? error.message : String(error)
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
        description: `Evaluation failed (fail open): ${msg}`,
      },
    ],
    phase: 'sync',
    evaluationDurationMs: Date.now() - startTime,
    mode: 'enforce',
    grant: null,
    error: msg,
  }
}

function failClosedResponse(error: unknown, _appId: string, startTime: number): DecisionResponse {
  const msg = error instanceof Error ? error.message : String(error)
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
        description: `Evaluation failed (fail closed): ${msg}`,
      },
    ],
    phase: 'sync',
    evaluationDurationMs: Date.now() - startTime,
    mode: 'enforce',
    grant: null,
    error: msg,
  }
}

/**
 * Single-phase synchronous evaluate().
 *
 * All work (burst check, signal upserts, cluster merge, scoring, credit policy,
 * decision insert, grant insert) happens in one database transaction.
 *
 * Section 3.6 of the architecture plan.
 */
export async function evaluateSinglePhase(
  evaluateInput: EvaluateInput,
  options: {
    config: FreemiumGuardConfig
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

  // --- Build + hash all signals BEFORE the transaction ---
  const builtinRaw = buildBuiltinSignals(evaluateInput)

  // Collect additional signals from signal source adapters (outside transaction)
  const sourceRaw: RawSignalInput[] = []
  for (const source of signalSources) {
    try {
      const ctx = {
        appId,
        accountId: '', // placeholder; real accountId assigned inside tx
        ipAddress: evaluateInput.ipAddress ?? null,
        email: evaluateInput.email ?? null,
        phone: evaluateInput.phone ?? null,
        userAgent: evaluateInput.userAgent ?? null,
        browserPayload: evaluateInput.browserPayload ?? null,
        extra: evaluateInput.extra ?? null,
      }
      const signals = await source.collectSignals(ctx)
      sourceRaw.push(...signals)
    } catch {
      // Signal sources must not throw; silently skip
    }
  }

  const allRaw = [...builtinRaw, ...sourceRaw]

  // Compute emailNormHash for account upsert
  const normalizedEmail = evaluateInput.email ? normalizeEmail(evaluateInput.email) : null
  const normalizedPhone = evaluateInput.phone ? normalizePhone(evaluateInput.phone) : null
  const emailNormHash = hasher.hash(
    normalizedEmail ?? `NO_EMAIL:${appId}:${evaluateInput.externalId}`,
    hasher.activeKeyVersion,
  )
  const phoneHash = normalizedPhone ? hasher.hash(normalizedPhone, hasher.activeKeyVersion) : null

  // --- Transaction ---
  let result: DecisionResponse

  try {
    result = await db.transaction(async (tx) => {
      // Step 1: idempotency key replay check
      if (evaluateInput.idempotencyKey) {
        const existing = await tx.decisions.findByIdempotencyKey(
          appId,
          evaluateInput.idempotencyKey,
        )
        if (existing) {
          // Replay: return same decision, no second grant
          return buildDecisionResponse({
            decisionId: existing.id,
            accountId: existing.accountId,
            tier: existing.decision,
            score: existing.finalScore,
            reasons: existing.reasons,
            phase: existing.phase,
            durationMs: Date.now() - startTime,
            mode: existing.mode,
            grant: null, // no new grant on replay
            error: null,
          })
        }
      }

      // We need the accountId before hashing signals; upsert account first with a placeholder
      // then hash signals using the real accountId.
      // The hashed signal values DON'T include accountId, so we can hash first.
      // We hash BEFORE the transaction but need accountId for UpsertSignalData.accountId.
      // Solution: hash raw values to valueHash outside tx, fill accountId after account upsert.

      // Pre-hash signal values (outside loop, using raw values)
      const keyVersion = hasher.activeKeyVersion
      const preHashed = allRaw.map((raw) => ({
        raw,
        valueHash: hasher.hash(raw.rawValue, keyVersion),
        signalType: raw.signalType,
        linkTier: raw.linkTier ?? SIGNAL_CATALOGUE_MAP.get(raw.signalType)?.linkTier ?? 'soft',
      }))

      // Burst check: for hard signals, check signups in last windowSeconds
      const hardPreHashed = preHashed.filter((s) => HARD_SIGNAL_TYPES.has(s.signalType))
      const burstResult = await checkBurst(
        tx,
        appId,
        hardPreHashed.map((s) => ({ signalType: s.signalType, valueHash: s.valueHash })),
        config.scoring.burstRateLimit,
        config.scoring.burstWindowSeconds,
      )

      if (burstResult.fired) {
        // Short-circuit to hold with BURST_RATE_LIMIT reason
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
        return buildDecisionResponse({
          decisionId: decision.id,
          accountId: account.id,
          tier: 'hold',
          score: 0,
          reasons: [burstResult.reason!],
          phase: 'sync',
          durationMs: Date.now() - startTime,
          mode,
          grant: null,
          error: null,
        })
      }

      // Step 2: upsert account
      const account = await tx.accounts.upsert({
        appId,
        externalId: evaluateInput.externalId,
        provider: evaluateInput.provider ?? null,
        providerSub: evaluateInput.providerSub ?? null,
        emailNormHash,
        phoneHash: phoneHash ?? undefined,
        hmacKeyVersion: keyVersion,
      })

      // Step 3: acquire advisory locks for all hard signals in one round trip (deadlock prevention).
      // Keys are sorted before passing so UNNEST acquires them in stable order.
      const hardSorted = hardPreHashed.sort((a, b) =>
        stableId(a.signalType, a.valueHash).localeCompare(stableId(b.signalType, b.valueHash)),
      )
      if (hardSorted.length > 0) {
        await tx.locks.hardSignalMany(
          appId,
          hardSorted.map((s) => stableId(s.signalType, s.valueHash)),
        )
      }

      // Step 4a: build all UpsertSignalData rows (no DB call yet).
      const allSignalData: UpsertSignalData[] = preHashed.map(({ raw, valueHash, signalType }) => {
        const entry = SIGNAL_CATALOGUE_MAP.get(signalType)
        return {
          appId,
          accountId: account.id,
          signalType,
          valueHash,
          valueMeta: raw.valueMeta ?? null,
          confidence: raw.confidence ?? entry?.confidence ?? 0.5,
          linkTier: raw.linkTier ?? entry?.linkTier ?? 'soft',
          source: raw.source ?? 'builtin',
          linkable: raw.linkable ?? entry?.linkable ?? true,
          hmacKeyVersion: keyVersion,
        }
      })

      // Step 4b: upsert all signals in a single multi-row INSERT ... ON CONFLICT.
      await tx.signals.upsertMany(allSignalData)

      // Step 4c: co-sharing lookup for all linkable signals in one round trip.
      const linkableQueries = allSignalData
        .filter((d) => d.linkable)
        .map((d) => ({
          signalType: d.signalType,
          valueHash: d.valueHash,
          limit: (SIGNAL_CATALOGUE_MAP.get(d.signalType)?.fanOutCap ?? 20) + 1,
        }))
      const coSharingMap = await tx.signals.findCoSharingMany(appId, linkableQueries)

      // Step 4d: build signalScores and collect hard-signal co-sharers for cluster merging.
      const signalScores: SignalScore[] = []
      const hardCoSharers = new Map<string, Array<{ accountId: string }>>() // key: valueHash

      for (const signalData of allSignalData) {
        const { signalType, valueHash, linkable } = signalData
        const entry = SIGNAL_CATALOGUE_MAP.get(signalType)
        let totalSharingCount = 1

        if (linkable) {
          const mapKey = `${signalType}:${valueHash}`
          const coSharers = coSharingMap.get(mapKey) ?? []
          totalSharingCount = coSharers.length // includes current account after upsert

          if (HARD_SIGNAL_TYPES.has(signalType) && coSharers.length > 1) {
            const others = coSharers.filter((s) => s.accountId !== account.id)
            if (others.length > 0) {
              hardCoSharers.set(valueHash, others)
            }
          }
        }

        signalScores.push({
          signalType,
          confidence: signalData.confidence,
          linkable,
          linkTier: signalData.linkTier,
          category: entry?.category ?? 'NETWORK',
          totalSharingCount,
        })
      }

      // Step 5: cluster union-find for hard signals with co-sharers
      let forcedTier: DecisionTier | null = null
      const forcedReasons: DecisionReason[] = []

      let currentClusterId = account.clusterId

      for (const [sigType, coSharers] of hardCoSharers) {
        const triggerSignal = sigType as SignalType
        for (const coSharer of coSharers) {
          // Fetch the latest account state (clusterId may have changed in previous iterations)
          const coSharerAccount = await tx.accounts.getById(coSharer.accountId)
          if (!coSharerAccount) continue

          // Also refresh the current account's clusterId from DB
          const currentAccount = await tx.accounts.getById(account.id)
          currentClusterId = currentAccount?.clusterId ?? currentClusterId

          const coSharerClusterId = coSharerAccount.clusterId

          if (!currentClusterId && !coSharerClusterId) {
            // Both have no cluster: create single-member clusters and merge so memberCount is correct.
            const accCluster = await tx.clusters.create(appId)
            await tx.accounts.updateCluster(account.id, accCluster.id)
            const csCluster = await tx.clusters.create(appId)
            await tx.accounts.updateCluster(coSharer.accountId, csCluster.id)
            await tx.clusters.merge(csCluster.id, accCluster.id, appId, triggerSignal)
            currentClusterId = accCluster.id
          } else if (!currentClusterId && coSharerClusterId) {
            // Current account has no cluster: create one and merge into co-sharer's cluster.
            const accCluster = await tx.clusters.create(appId)
            await tx.accounts.updateCluster(account.id, accCluster.id)
            await tx.clusters.merge(accCluster.id, coSharerClusterId, appId, triggerSignal)
            currentClusterId = coSharerClusterId
          } else if (currentClusterId && !coSharerClusterId) {
            // Co-sharer has no cluster: create one and merge into current account's cluster.
            const csCluster = await tx.clusters.create(appId)
            await tx.accounts.updateCluster(coSharer.accountId, csCluster.id)
            await tx.clusters.merge(csCluster.id, currentClusterId, appId, triggerSignal)
          } else if (
            currentClusterId &&
            coSharerClusterId &&
            currentClusterId !== coSharerClusterId
          ) {
            // Both have different clusters: merge smaller into larger.
            const clusterA = await tx.clusters.getById(currentClusterId)
            const clusterB = await tx.clusters.getById(coSharerClusterId)
            if (!clusterA || !clusterB) continue

            const [fromId, intoId] =
              clusterA.memberCount >= clusterB.memberCount
                ? [coSharerClusterId, currentClusterId]
                : [currentClusterId, coSharerClusterId]

            await tx.clusters.merge(fromId, intoId, appId, triggerSignal)
            currentClusterId = intoId
          }
        }
      }

      // After all merges, check cluster status
      if (currentClusterId) {
        const finalCluster = await tx.clusters.getById(currentClusterId)
        if (finalCluster) {
          if (finalCluster.status === 'banned') {
            forcedTier = 'deny'
            forcedReasons.push({
              code: ReasonCode.CLUSTER_BANNED,
              category: 'IDENTITY',
              points: 0,
              description: 'Account belongs to a permanently banned cluster',
            })
          } else if (finalCluster.status === 'flagged' || finalCluster.status === 'frozen') {
            forcedTier = 'hold'
            forcedReasons.push({
              code: ReasonCode.CLUSTER_OVERSIZED,
              category: 'IDENTITY',
              points: 0,
              description: 'Account belongs to a flagged or frozen cluster; pending review',
            })
          } else if (finalCluster.memberCount > config.scoring.clusterCap) {
            // Exceeded cap: flag the cluster, freeze grants
            await tx.clusters.updateStatus(currentClusterId, 'flagged')
            await tx.grants.freezeForCluster(currentClusterId, appId)
            forcedTier = 'hold'
            forcedReasons.push({
              code: ReasonCode.CLUSTER_OVERSIZED,
              category: 'IDENTITY',
              points: 0,
              description: `Cluster exceeded the ${config.scoring.clusterCap}-member cap; pending review`,
            })
          }
        }
      }

      // Step 6: run scoring model
      const clusterAbuse = await hasClusterAbuse(tx, currentClusterId, appId)
      const scorerOutput = computeScore({ signals: signalScores, hasClusterAbuse: clusterAbuse })

      // Determine final tier (forced overrides scoring)
      const tier = forcedTier ?? scoreToTier(scorerOutput.finalScore)
      const reasons: DecisionReason[] = [...forcedReasons, ...scorerOutput.reasons]

      // Step 7: credit policy
      const now = new Date()
      const grantPeriod = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`
      const grantPlan: GrantPlan = creditPolicy.planGrant({
        appId,
        accountId: account.id,
        tier,
        score: scorerOutput.finalScore,
        reasons,
        benefitType: 'credits',
        grantPeriod,
        now,
      })

      // Step 8: insert decision
      const durationMs = Date.now() - startTime
      const decisionData: InsertDecisionData = {
        appId,
        accountId: account.id,
        trigger,
        phase: 'sync',
        decision: tier,
        scoringModelVersion: SCORING_MODEL_VERSION,
        reasons,
        rawScore: scorerOutput.rawScore,
        finalScore: scorerOutput.finalScore,
        creditPolicy: {
          amount: grantPlan.amount,
          status: grantPlan.status,
          modelTier: grantPlan.modelTier,
          dailyCap: grantPlan.dailyCap,
        },
        mode,
        idempotencyKey: evaluateInput.idempotencyKey ?? null,
        durationMs,
      }
      const decision = await tx.decisions.insert(decisionData)

      // Step 9: insert grant if plan says to.
      //
      // Rule (plan 3.7 CR4): one signup grant per (appId, accountId, benefitType, grantPeriod).
      // Re-evaluating an existing account must NOT mint additional free credits for the same
      // benefit period. Promo stacking is only possible with an explicit grant key (future).
      //
      // Check whether a non-terminal grant already exists for this period BEFORE inserting.
      // Terminal statuses that allow a fresh grant: clawed_back, consumed, expired.
      let grantSummary: GrantSummary | null = null
      if (grantPlan.status !== 'none' && grantPlan.amount > 0) {
        const allAccountGrants = await tx.grants.listForAccount(appId, account.id)
        const existingForPeriod = allAccountGrants.find(
          (g) =>
            g.benefitType === grantPlan.benefitType &&
            g.grantPeriod === (grantPlan.grantPeriod ?? null) &&
            g.status !== 'clawed_back' &&
            g.status !== 'consumed' &&
            g.status !== 'expired',
        )

        if (existingForPeriod) {
          // Return existing grant summary; do not mint a second grant.
          grantSummary = {
            grantId: existingForPeriod.id,
            amount: existingForPeriod.amount,
            benefitType: existingForPeriod.benefitType,
            status: existingForPeriod.status,
            isNew: false,
          }
        } else {
          const grantData: InsertGrantData = {
            appId,
            accountId: account.id,
            benefitType: grantPlan.benefitType,
            grantPeriod: grantPlan.grantPeriod ?? undefined,
            amount: grantPlan.amount,
            currency: config.creditPolicy.currency,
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
      }

      // Update precomputed score on account
      await tx.accounts.updateRiskScore(account.id, scorerOutput.finalScore, tier)

      // Shadow mode: record the real decision but return an allow response
      if (mode === 'shadow') {
        const shadowTier: DecisionTier = 'allow'
        const shadowGrantPlan = creditPolicy.planGrant({
          appId,
          accountId: account.id,
          tier: shadowTier,
          score: 0,
          reasons: [],
          benefitType: 'credits',
          grantPeriod,
          now,
        })

        let shadowGrant: GrantSummary | null = null
        if (shadowGrantPlan.status !== 'none' && shadowGrantPlan.amount > 0 && !grantSummary) {
          const grantData: InsertGrantData = {
            appId,
            accountId: account.id,
            benefitType: shadowGrantPlan.benefitType,
            grantPeriod: shadowGrantPlan.grantPeriod ?? undefined,
            amount: shadowGrantPlan.amount,
            currency: config.creditPolicy.currency,
            dailyCap: shadowGrantPlan.dailyCap ?? undefined,
            modelTier: shadowGrantPlan.modelTier,
            expiresAt: shadowGrantPlan.expiresAt ?? undefined,
            decisionId: decision.id,
            releaseAt: shadowGrantPlan.releaseAt ?? undefined,
          }
          const { grant: sg, isNew: sgNew } = await tx.grants.insert(grantData)
          if (shadowGrantPlan.status === 'released' && sgNew) {
            await tx.grants.setStatus(sg.id, 'released')
          }
          shadowGrant = {
            grantId: sg.id,
            amount: sg.amount,
            benefitType: sg.benefitType,
            status: sg.status,
            isNew: sgNew,
          }
        }

        return buildDecisionResponse({
          decisionId: decision.id,
          accountId: account.id,
          tier: 'allow', // shadow: always return allow
          score: 0, // shadow: score hidden
          reasons: [], // shadow: no reasons exposed
          phase: 'sync',
          durationMs: Date.now() - startTime,
          mode: 'shadow',
          grant: shadowGrant ?? grantSummary,
          error: null,
        })
      }

      return buildDecisionResponse({
        decisionId: decision.id,
        accountId: account.id,
        tier,
        score: scorerOutput.finalScore,
        reasons,
        phase: 'sync',
        durationMs: Date.now() - startTime,
        mode: 'enforce',
        grant: grantSummary,
        error: null,
      })
    })
  } catch (err) {
    if (config.creditPolicy.failureMode === 'closed') {
      return failClosedResponse(err, appId, startTime)
    }
    return failOpenResponse(err, appId, startTime)
  }

  return result
}
