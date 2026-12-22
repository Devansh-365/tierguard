import type { DatabasePort } from '@freemium-guard/shared'

export interface RecordSpendParams {
  db: DatabasePort
  appId: string
  /**
   * Internal UUID of the account. Provide this OR externalId: if both are
   * given, accountId takes precedence.
   */
  accountId?: string
  /**
   * The app's own user id. When supplied without accountId the function
   * resolves the internal UUID via accounts.getByExternalId first.
   */
  externalId?: string
  benefitType: string
  amount: number
}

export interface RecordSpendSuccess {
  readonly ok: true
  readonly remaining: number
  /** Remaining daily allowance for today; Number.MAX_SAFE_INTEGER when no daily cap applies. */
  readonly dailyRemaining: number
}

export interface RecordSpendFailure {
  readonly ok: false
  readonly reason: 'INSUFFICIENT_CREDITS' | 'NO_GRANT'
}

export type RecordSpendResult = RecordSpendSuccess | RecordSpendFailure

/**
 * Atomically deduct credits from the account's active grant.
 *
 * Uses tx.grants.atomicDecrement only (never read-then-write).
 * Credits can never go negative: if `remaining < amount` the decrement is
 * rejected and this function returns a typed failure.
 *
 * Returns remaining and dailyRemaining on success, or a typed failure.
 */
export async function recordSpend(params: RecordSpendParams): Promise<RecordSpendResult> {
  const { db, appId, benefitType, amount } = params

  return db.transaction(async (tx) => {
    // Resolve accountId from externalId if needed
    let accountId = params.accountId
    if (!accountId) {
      if (!params.externalId) {
        return { ok: false, reason: 'NO_GRANT' }
      }
      const acct = await tx.accounts.getByExternalId(appId, params.externalId)
      if (!acct) return { ok: false, reason: 'NO_GRANT' }
      accountId = acct.id
    }

    const result = await tx.grants.atomicDecrement({
      appId,
      accountId,
      benefitType,
      cost: amount,
    })

    if (result === null) {
      // Determine the best rejection reason
      const grants = await tx.grants.listForAccount(appId, accountId)
      const benefitGrants = grants.filter((g) => g.benefitType === benefitType)
      return {
        ok: false,
        reason: benefitGrants.length === 0 ? 'NO_GRANT' : 'INSUFFICIENT_CREDITS',
      }
    }

    // Find the updated grant to compute dailyRemaining
    const grants = await tx.grants.getActive(appId, accountId, benefitType)
    const updatedGrant = grants.find((g) => g.remaining === result.remaining) ?? grants[0] ?? null

    const dailyRemaining =
      updatedGrant?.dailyCap != null
        ? Math.max(0, updatedGrant.dailyCap - result.dailySpent)
        : Number.MAX_SAFE_INTEGER

    return { ok: true, remaining: result.remaining, dailyRemaining }
  })
}
