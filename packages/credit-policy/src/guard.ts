import type { ClusterStatus, DatabasePort, Grant, GuardResult } from '@freemium-guard/shared'

export interface GuardParams {
  db: DatabasePort
  appId: string
  /**
   * Internal UUID of the account. Provide this OR externalId: if both are
   * given, accountId takes precedence.
   */
  accountId?: string
  /**
   * The app's own user id (externalId). When supplied without accountId the
   * guard resolves the internal UUID via accounts.getByExternalId first.
   */
  externalId?: string
  benefitType: string
  cost: number
}

const FALLBACK_MODEL_TIER = 'standard' as const

function todayString(): string {
  return new Date().toISOString().slice(0, 10)
}

/**
 * Pre-spend guard check. Fast indexed read; no scoring.
 *
 * Checks in order:
 *   1. Cluster banned
 *   2. No grants exist for this account+benefitType
 *   3. All matching grants frozen, expired, daily-cap-exceeded, or insufficient
 *
 * Returns GuardResult with allowed=true and the modelTier from the matching
 * grant when spend is permitted.
 */
export async function guard(params: GuardParams): Promise<GuardResult> {
  const { db, appId, benefitType, cost } = params

  return db.transaction(async (tx) => {
    // Resolve accountId and fetch grants+cluster status in as few round trips as possible.
    let accountId = params.accountId
    let allGrants: Grant[]
    let clusterStatus: ClusterStatus | null

    if (!accountId) {
      if (!params.externalId) {
        return denied('NO_GRANT', FALLBACK_MODEL_TIER)
      }
      // 1 round trip: combines the externalId lookup with the grants+cluster fetch.
      const result = await tx.grants.listForExternalIdWithClusterStatus(appId, params.externalId)
      if (!result.accountId) return denied('NO_GRANT', FALLBACK_MODEL_TIER)
      accountId = result.accountId
      allGrants = result.grants
      clusterStatus = result.clusterStatus
    } else {
      // accountId already known: 1 round trip for grants+cluster.
      const result = await tx.grants.listForAccountWithClusterStatus(appId, accountId)
      allGrants = result.grants
      clusterStatus = result.clusterStatus
    }

    if (clusterStatus === 'banned') {
      return denied('CLUSTER_BANNED', FALLBACK_MODEL_TIER)
    }
    const grants = allGrants.filter((g) => g.benefitType === benefitType)

    if (grants.length === 0) {
      return denied('NO_GRANT', FALLBACK_MODEL_TIER)
    }

    const now = new Date()
    const today = todayString()

    // 3. Find the first eligible grant
    for (const grant of grants) {
      // Must be in released status
      if (grant.status !== 'released') continue
      // Must not be expired
      if (grant.expiresAt !== null && grant.expiresAt <= now) continue
      // Must have enough remaining
      if (grant.remaining < cost) continue
      // Daily cap check
      if (grant.dailyCap !== null) {
        const spentToday = grant.dailySpentDate === today ? grant.dailySpent : 0
        if (spentToday + cost > grant.dailyCap) continue
      }

      // This grant is eligible
      const spentToday = grant.dailySpentDate === today ? grant.dailySpent : 0
      const dailyRemaining =
        grant.dailyCap !== null ? grant.dailyCap - spentToday : Number.MAX_SAFE_INTEGER

      return {
        allowed: true,
        remainingCredits: grant.remaining,
        dailyRemaining,
        modelTier: grant.modelTier ?? FALLBACK_MODEL_TIER,
        reason: null,
      } satisfies GuardResult
    }

    // No eligible grant found: determine why
    let hasFrozen = false
    let hasExpired = false
    let hasDailyCap = false
    let hasInsufficient = false

    for (const grant of grants) {
      if (grant.status === 'frozen' || grant.status === 'clawed_back') {
        hasFrozen = true
        continue
      }
      if (grant.status !== 'released') continue
      if (grant.expiresAt !== null && grant.expiresAt <= now) {
        hasExpired = true
        continue
      }
      if (grant.dailyCap !== null) {
        const spentToday = grant.dailySpentDate === today ? grant.dailySpent : 0
        if (spentToday + cost > grant.dailyCap) {
          hasDailyCap = true
          continue
        }
      }
      if (grant.remaining < cost) {
        hasInsufficient = true
      }
    }

    let reason: GuardResult['reason']
    if (hasFrozen) reason = 'GRANT_FROZEN'
    else if (hasExpired) reason = 'GRANT_EXPIRED'
    else if (hasDailyCap) reason = 'DAILY_CAP_REACHED'
    else if (hasInsufficient) reason = 'INSUFFICIENT_CREDITS'
    else reason = 'NO_GRANT'

    return denied(reason, FALLBACK_MODEL_TIER)
  })
}

function denied(
  reason: GuardResult['reason'],
  modelTier: 'standard' | 'reduced' | 'cheapest',
): GuardResult {
  return { allowed: false, remainingCredits: 0, dailyRemaining: 0, modelTier, reason }
}
