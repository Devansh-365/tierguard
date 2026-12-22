import type { CreditPolicyEngine, GrantPlan, GrantPlanInput } from '@tierguard/shared'
import { NodeCryptoHasher, resolveConfig } from '@tierguard/shared'
import { createInMemoryDatabase, MAGIC_APP_ID, TEST_HMAC_SECRET } from '@tierguard/shared/testing'
import { describe, expect, it } from 'vitest'
import { createTierguard } from '../guard.js'

// First sign-up gets released credits, every later one gets credits that wait (like allow_reduced).
let calls = 0
const policy: CreditPolicyEngine = {
  planGrant(input: GrantPlanInput): GrantPlan {
    calls++
    return {
      benefitType: input.benefitType,
      releaseAt: calls === 1 ? null : new Date(Date.now() + 86_400_000),
      dailyCap: null,
      expiresAt: null,
      grantPeriod: input.grantPeriod,
      requiresVerification: null,
      amount: 100,
      status: calls === 1 ? 'released' : 'pending',
      modelTier: 'standard',
    }
  },
}

describe('late hard signal on a farm', () => {
  it('freezes credits that are still waiting to release and marks the copy as held', async () => {
    const db = createInMemoryDatabase()
    const hasher = new NodeCryptoHasher([{ version: 1, secret: TEST_HMAC_SECRET }])
    const config = resolveConfig({
      hmacSecret: TEST_HMAC_SECRET,
      appId: MAGIC_APP_ID,
      mode: 'enforce',
    })
    const tg = createTierguard({ config, db, creditPolicy: policy, hasher })

    await tg.evaluate({ appId: MAGIC_APP_ID, externalId: 'first', email: 'first@tg.test' })
    await new Promise((r) => setTimeout(r, 5))
    await tg.evaluate({ appId: MAGIC_APP_ID, externalId: 'copy', email: 'copy@tg.test' })

    const ids = await db.transaction(async (tx) => ({
      first: (await tx.accounts.getByExternalId(MAGIC_APP_ID, 'first'))!.id,
      copy: (await tx.accounts.getByExternalId(MAGIC_APP_ID, 'copy'))!.id,
    }))
    const card = hasher.hash('card-shared', 1)
    for (const accountId of [ids.first, ids.copy]) {
      await tg.recordVerifiedSignals({
        appId: MAGIC_APP_ID,
        accountId,
        signals: [{ signalType: 'card_fingerprint', valueHash: card, hmacKeyVersion: 1 }],
      })
    }

    const after = await db.transaction(async (tx) => ({
      firstGrants: await tx.grants.listForAccount(MAGIC_APP_ID, ids.first),
      copyGrants: await tx.grants.listForAccount(MAGIC_APP_ID, ids.copy),
      copy: await tx.accounts.getById(ids.copy),
    }))
    expect(after.firstGrants.map((g) => g.status)).toEqual(['released'])
    expect(after.copyGrants.map((g) => g.status)).toEqual(['frozen'])
    expect(after.copyGrants[0]?.frozenAt).toBeTruthy()
    expect(after.copy?.riskTier).toBe('hold')
    expect(after.copy?.riskScore).toBeGreaterThanOrEqual(80)
  })
})
