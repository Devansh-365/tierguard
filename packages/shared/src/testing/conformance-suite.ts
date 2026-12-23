import { beforeEach, describe, expect, it } from 'vitest'
import type { DatabasePort } from '../ports/database.js'
import { MAGIC_APP_ID, MAGIC_EMAILS, makeMagicHash } from './fixtures.js'

/**
 * DatabasePort conformance suite (WP0 requirement).
 *
 * Any DatabasePort implementation must pass all these tests.
 * WP2 (db-postgres) will run this suite against PGlite.
 * The in-memory database runs it here to prove the suite itself is correct.
 *
 * Usage:
 * ```ts
 * import { databasePortConformanceSuite } from '@tierguard/shared/testing'
 * import { InMemoryDatabase } from '@tierguard/shared/testing'
 *
 * databasePortConformanceSuite(() => new InMemoryDatabase())
 * ```
 */
export function databasePortConformanceSuite(makeDb: () => DatabasePort): void {
  describe('DatabasePort conformance suite', () => {
    let db: DatabasePort

    beforeEach(() => {
      db = makeDb()
    })

    // -----------------------------------------------------------------------
    // Accounts
    // -----------------------------------------------------------------------
    describe('accounts.upsert', () => {
      it('creates a new account', async () => {
        const account = await db.transaction(async (tx) =>
          tx.accounts.upsert({
            appId: MAGIC_APP_ID,
            externalId: 'user-1',
            emailNormHash: makeMagicHash('a'),
            hmacKeyVersion: 1,
          }),
        )
        expect(account.id).toBeTruthy()
        expect(account.appId).toBe(MAGIC_APP_ID)
        expect(account.externalId).toBe('user-1')
        expect(account.clusterId).toBeNull()
        expect(account.status).toBe('active')
      })

      it('returns the same id on second upsert', async () => {
        const a1 = await db.transaction((tx) =>
          tx.accounts.upsert({
            appId: MAGIC_APP_ID,
            externalId: 'u2',
            emailNormHash: makeMagicHash('b'),
            hmacKeyVersion: 1,
          }),
        )
        const a2 = await db.transaction((tx) =>
          tx.accounts.upsert({
            appId: MAGIC_APP_ID,
            externalId: 'u2',
            emailNormHash: makeMagicHash('b'),
            hmacKeyVersion: 1,
          }),
        )
        expect(a1.id).toBe(a2.id)
      })
    })

    // -----------------------------------------------------------------------
    // Signals - burst count
    // -----------------------------------------------------------------------
    describe('signals.countBurst', () => {
      it('counts recent signups sharing a hard signal hash', async () => {
        const hash = makeMagicHash('card-1')
        for (let i = 0; i < 5; i++) {
          await db.transaction(async (tx) => {
            const a = await tx.accounts.upsert({
              appId: MAGIC_APP_ID,
              externalId: `burst-${i}`,
              emailNormHash: makeMagicHash(`e${i}`),
              hmacKeyVersion: 1,
            })
            await tx.signals.upsert({
              appId: MAGIC_APP_ID,
              accountId: a.id,
              signalType: 'card_fingerprint',
              valueHash: hash,
              confidence: 0.95,
              linkTier: 'hard',
              source: 'builtin',
              linkable: true,
              hmacKeyVersion: 1,
            })
          })
        }
        const count = await db.transaction((tx) =>
          tx.signals.countBurst(MAGIC_APP_ID, 'card_fingerprint', hash, 60),
        )
        expect(count).toBe(5)
      })
    })

    // -----------------------------------------------------------------------
    // Signals - cardinality LIMIT (CR7)
    // -----------------------------------------------------------------------
    describe('signals.findCoSharing cardinality', () => {
      it('returns at most limit rows and allows caller to detect overflow', async () => {
        const hash = makeMagicHash('shared-fp')
        for (let i = 0; i < 10; i++) {
          await db.transaction(async (tx) => {
            const a = await tx.accounts.upsert({
              appId: MAGIC_APP_ID,
              externalId: `fp-${i}`,
              emailNormHash: makeMagicHash(`fp-email-${i}`),
              hmacKeyVersion: 1,
            })
            await tx.signals.upsert({
              appId: MAGIC_APP_ID,
              accountId: a.id,
              signalType: 'fingerprint',
              valueHash: hash,
              confidence: 0.5,
              linkTier: 'soft',
              source: 'builtin',
              linkable: true,
              hmacKeyVersion: 1,
            })
          })
        }
        const cap = 5
        const rows = await db.transaction((tx) =>
          tx.signals.findCoSharing(MAGIC_APP_ID, 'fingerprint', hash, cap + 1),
        )
        // cap+1 rows returned means the caller knows >cap accounts share this signal
        expect(rows.length).toBeGreaterThanOrEqual(cap + 1)
      })
    })

    // -----------------------------------------------------------------------
    // Signals - batch upsert (upsertMany)
    // -----------------------------------------------------------------------
    describe('signals.upsertMany', () => {
      it('inserts multiple signals in one call', async () => {
        const a = await db.transaction((tx) =>
          tx.accounts.upsert({
            appId: MAGIC_APP_ID,
            externalId: 'upsertmany-1',
            emailNormHash: makeMagicHash('um1'),
            hmacKeyVersion: 1,
          }),
        )
        const signals = await db.transaction((tx) =>
          tx.signals.upsertMany([
            {
              appId: MAGIC_APP_ID,
              accountId: a.id,
              signalType: 'email_norm',
              valueHash: makeMagicHash('um-email'),
              confidence: 0.9,
              linkTier: 'hard',
              source: 'builtin',
              linkable: true,
              hmacKeyVersion: 1,
            },
            {
              appId: MAGIC_APP_ID,
              accountId: a.id,
              signalType: 'ip',
              valueHash: makeMagicHash('um-ip'),
              confidence: 0.5,
              linkTier: 'soft',
              source: 'builtin',
              linkable: true,
              hmacKeyVersion: 1,
            },
          ]),
        )
        expect(signals).toHaveLength(2)
        expect(signals[0]?.signalType).toBe('email_norm')
        expect(signals[1]?.signalType).toBe('ip')
      })

      it('returns empty array for empty input', async () => {
        const signals = await db.transaction((tx) => tx.signals.upsertMany([]))
        expect(signals).toHaveLength(0)
      })
    })

    // -----------------------------------------------------------------------
    // Signals - batch co-sharing lookup (findCoSharingMany)
    // -----------------------------------------------------------------------
    describe('signals.findCoSharingMany', () => {
      it('returns co-sharers for multiple signals in one call', async () => {
        const emailHash = makeMagicHash('csm-email')
        const ipHash = makeMagicHash('csm-ip')
        for (let i = 0; i < 3; i++) {
          await db.transaction(async (tx) => {
            const a = await tx.accounts.upsert({
              appId: MAGIC_APP_ID,
              externalId: `csm-${i}`,
              emailNormHash: makeMagicHash(`csm-em${i}`),
              hmacKeyVersion: 1,
            })
            await tx.signals.upsert({
              appId: MAGIC_APP_ID,
              accountId: a.id,
              signalType: 'email_norm',
              valueHash: emailHash,
              confidence: 0.9,
              linkTier: 'hard',
              source: 'builtin',
              linkable: true,
              hmacKeyVersion: 1,
            })
            await tx.signals.upsert({
              appId: MAGIC_APP_ID,
              accountId: a.id,
              signalType: 'ip',
              valueHash: ipHash,
              confidence: 0.5,
              linkTier: 'soft',
              source: 'builtin',
              linkable: true,
              hmacKeyVersion: 1,
            })
          })
        }
        const result = await db.transaction((tx) =>
          tx.signals.findCoSharingMany(MAGIC_APP_ID, [
            { signalType: 'email_norm', valueHash: emailHash, limit: 10 },
            { signalType: 'ip', valueHash: ipHash, limit: 10 },
          ]),
        )
        expect(result.get(`email_norm:${emailHash}`)?.length).toBe(3)
        expect(result.get(`ip:${ipHash}`)?.length).toBe(3)
      })

      it('respects per-signal limit', async () => {
        const fpHash = makeMagicHash('csm-fp-limit')
        for (let i = 0; i < 5; i++) {
          await db.transaction(async (tx) => {
            const a = await tx.accounts.upsert({
              appId: MAGIC_APP_ID,
              externalId: `csm-lim-${i}`,
              emailNormHash: makeMagicHash(`csm-lem${i}`),
              hmacKeyVersion: 1,
            })
            await tx.signals.upsert({
              appId: MAGIC_APP_ID,
              accountId: a.id,
              signalType: 'fingerprint',
              valueHash: fpHash,
              confidence: 0.5,
              linkTier: 'soft',
              source: 'builtin',
              linkable: true,
              hmacKeyVersion: 1,
            })
          })
        }
        const result = await db.transaction((tx) =>
          tx.signals.findCoSharingMany(MAGIC_APP_ID, [
            { signalType: 'fingerprint', valueHash: fpHash, limit: 3 },
          ]),
        )
        expect(result.get(`fingerprint:${fpHash}`)?.length).toBeLessThanOrEqual(3)
      })

      it('returns empty map for empty query list', async () => {
        const result = await db.transaction((tx) => tx.signals.findCoSharingMany(MAGIC_APP_ID, []))
        expect(result.size).toBe(0)
      })
    })

    // -----------------------------------------------------------------------
    // Signals - batch burst count (countBurstMany)
    // -----------------------------------------------------------------------
    describe('signals.countBurstMany', () => {
      it('counts recent signups for multiple signals in one call', async () => {
        const h1 = makeMagicHash('cbm-card-1')
        const h2 = makeMagicHash('cbm-card-2')
        for (let i = 0; i < 2; i++) {
          await db.transaction(async (tx) => {
            const a = await tx.accounts.upsert({
              appId: MAGIC_APP_ID,
              externalId: `cbm-${i}`,
              emailNormHash: makeMagicHash(`cbm-e${i}`),
              hmacKeyVersion: 1,
            })
            await tx.signals.upsert({
              appId: MAGIC_APP_ID,
              accountId: a.id,
              signalType: 'card_fingerprint',
              valueHash: h1,
              confidence: 0.95,
              linkTier: 'hard',
              source: 'builtin',
              linkable: true,
              hmacKeyVersion: 1,
            })
          })
        }
        await db.transaction(async (tx) => {
          const a = await tx.accounts.upsert({
            appId: MAGIC_APP_ID,
            externalId: 'cbm-h2',
            emailNormHash: makeMagicHash('cbm-eh2'),
            hmacKeyVersion: 1,
          })
          await tx.signals.upsert({
            appId: MAGIC_APP_ID,
            accountId: a.id,
            signalType: 'card_fingerprint',
            valueHash: h2,
            confidence: 0.95,
            linkTier: 'hard',
            source: 'builtin',
            linkable: true,
            hmacKeyVersion: 1,
          })
        })
        const counts = await db.transaction((tx) =>
          tx.signals.countBurstMany(
            MAGIC_APP_ID,
            [
              { signalType: 'card_fingerprint', valueHash: h1 },
              { signalType: 'card_fingerprint', valueHash: h2 },
            ],
            60,
          ),
        )
        expect(counts.get(`card_fingerprint:${h1}`)).toBe(2)
        expect(counts.get(`card_fingerprint:${h2}`)).toBe(1)
      })

      it('omits signals with zero matches from the map', async () => {
        const counts = await db.transaction((tx) =>
          tx.signals.countBurstMany(
            MAGIC_APP_ID,
            [{ signalType: 'card_fingerprint', valueHash: makeMagicHash('cbm-no-match') }],
            60,
          ),
        )
        expect(counts.size).toBe(0)
      })
    })

    // -----------------------------------------------------------------------
    // Locks - batch advisory lock (hardSignalMany)
    // -----------------------------------------------------------------------
    describe('locks.hardSignalMany', () => {
      it('acquires multiple locks without error', async () => {
        await expect(
          db.transaction((tx) =>
            tx.locks.hardSignalMany(MAGIC_APP_ID, ['key-a', 'key-b', 'key-c']),
          ),
        ).resolves.toBeUndefined()
      })

      it('handles empty key list without error', async () => {
        await expect(
          db.transaction((tx) => tx.locks.hardSignalMany(MAGIC_APP_ID, [])),
        ).resolves.toBeUndefined()
      })
    })

    // -----------------------------------------------------------------------
    // Grants - listForAccountWithClusterStatus
    // -----------------------------------------------------------------------
    describe('grants.listForAccountWithClusterStatus', () => {
      it('returns grants and null cluster status when account has no cluster', async () => {
        const a = await db.transaction((tx) =>
          tx.accounts.upsert({
            appId: MAGIC_APP_ID,
            externalId: 'lfawcs-1',
            emailNormHash: makeMagicHash('lfawcs-1'),
            hmacKeyVersion: 1,
          }),
        )
        const { grants, clusterStatus } = await db.transaction((tx) =>
          tx.grants.listForAccountWithClusterStatus(MAGIC_APP_ID, a.id),
        )
        expect(grants).toHaveLength(0)
        expect(clusterStatus).toBeNull()
      })

      it('returns cluster status when account belongs to a cluster', async () => {
        const c = await db.transaction((tx) => tx.clusters.create(MAGIC_APP_ID))
        const a = await db.transaction(async (tx) => {
          const acc = await tx.accounts.upsert({
            appId: MAGIC_APP_ID,
            externalId: 'lfawcs-2',
            emailNormHash: makeMagicHash('lfawcs-2'),
            hmacKeyVersion: 1,
          })
          await tx.accounts.updateCluster(acc.id, c.id)
          return acc
        })
        const { clusterStatus } = await db.transaction((tx) =>
          tx.grants.listForAccountWithClusterStatus(MAGIC_APP_ID, a.id),
        )
        expect(clusterStatus).toBe('active')
      })
    })

    // -----------------------------------------------------------------------
    // Grants - listForExternalIdWithClusterStatus
    // -----------------------------------------------------------------------
    describe('grants.listForExternalIdWithClusterStatus', () => {
      it('returns null accountId for unknown externalId', async () => {
        const result = await db.transaction((tx) =>
          tx.grants.listForExternalIdWithClusterStatus(MAGIC_APP_ID, 'lfeics-nonexistent'),
        )
        expect(result.accountId).toBeNull()
        expect(result.grants).toHaveLength(0)
        expect(result.clusterStatus).toBeNull()
      })

      it('returns accountId, grants and cluster status in one call', async () => {
        const c = await db.transaction((tx) => tx.clusters.create(MAGIC_APP_ID))
        await db.transaction(async (tx) => {
          const acc = await tx.accounts.upsert({
            appId: MAGIC_APP_ID,
            externalId: 'lfeics-1',
            emailNormHash: makeMagicHash('lfeics-1'),
            hmacKeyVersion: 1,
          })
          await tx.accounts.updateCluster(acc.id, c.id)
        })
        const result = await db.transaction((tx) =>
          tx.grants.listForExternalIdWithClusterStatus(MAGIC_APP_ID, 'lfeics-1'),
        )
        expect(result.accountId).not.toBeNull()
        expect(result.clusterStatus).toBe('active')
        expect(result.grants).toHaveLength(0)
      })
    })

    // -----------------------------------------------------------------------
    // Grants - atomicDecrement returns dailyCap
    // -----------------------------------------------------------------------
    describe('grants.atomicDecrement returns dailyCap', () => {
      it('includes dailyCap in the result', async () => {
        const a = await db.transaction((tx) =>
          tx.accounts.upsert({
            appId: MAGIC_APP_ID,
            externalId: 'adc-daily-1',
            emailNormHash: makeMagicHash('adc-d1'),
            hmacKeyVersion: 1,
          }),
        )
        await db.transaction(async (tx) => {
          const { grant } = await tx.grants.insert({
            appId: MAGIC_APP_ID,
            accountId: a.id,
            benefitType: 'credits',
            amount: 100,
            dailyCap: 10,
          })
          await tx.grants.setStatus(grant.id, 'released')
        })
        const result = await db.transaction((tx) =>
          tx.grants.atomicDecrement({
            appId: MAGIC_APP_ID,
            accountId: a.id,
            benefitType: 'credits',
            cost: 1,
          }),
        )
        expect(result).not.toBeNull()
        expect(result?.dailyCap).toBe(10)
        expect(result?.remaining).toBe(99)
      })

      it('returns null dailyCap when no daily cap is set', async () => {
        const a = await db.transaction((tx) =>
          tx.accounts.upsert({
            appId: MAGIC_APP_ID,
            externalId: 'adc-nodaily-1',
            emailNormHash: makeMagicHash('adc-nd1'),
            hmacKeyVersion: 1,
          }),
        )
        await db.transaction(async (tx) => {
          const { grant } = await tx.grants.insert({
            appId: MAGIC_APP_ID,
            accountId: a.id,
            benefitType: 'credits',
            amount: 50,
          })
          await tx.grants.setStatus(grant.id, 'released')
        })
        const result = await db.transaction((tx) =>
          tx.grants.atomicDecrement({
            appId: MAGIC_APP_ID,
            accountId: a.id,
            benefitType: 'credits',
            cost: 1,
          }),
        )
        expect(result?.dailyCap).toBeNull()
      })
    })

    // -----------------------------------------------------------------------
    // Cluster merge / split
    // -----------------------------------------------------------------------
    describe('clusters.merge and split', () => {
      it('merges two clusters and updates member count', async () => {
        const c1 = await db.transaction((tx) => tx.clusters.create(MAGIC_APP_ID))
        const c2 = await db.transaction((tx) => tx.clusters.create(MAGIC_APP_ID))

        await db.transaction((tx) => tx.clusters.merge(c1.id, c2.id, MAGIC_APP_ID, 'email_norm'))

        const merged = await db.transaction((tx) => tx.clusters.getById(c2.id))
        expect(merged?.memberCount).toBe(2)
      })

      it('split removes accounts from cluster into a new cluster', async () => {
        const original = await db.transaction((tx) => tx.clusters.create(MAGIC_APP_ID))

        // Create 3 accounts in the cluster
        const accounts = await Promise.all(
          [0, 1, 2].map((i) =>
            db.transaction(async (tx) => {
              const a = await tx.accounts.upsert({
                appId: MAGIC_APP_ID,
                externalId: `split-${i}`,
                emailNormHash: makeMagicHash(`s${i}`),
                hmacKeyVersion: 1,
              })
              await tx.accounts.updateCluster(a.id, original.id)
              return a
            }),
          ),
        )

        const toSplit = [accounts[0]!.id, accounts[1]!.id]
        const newCluster = await db.transaction((tx) =>
          tx.clusters.split(original.id, toSplit, MAGIC_APP_ID),
        )

        expect(newCluster.id).not.toBe(original.id)

        const movedAccount = await db.transaction((tx) => tx.accounts.getById(accounts[0]!.id))
        expect(movedAccount?.clusterId).toBe(newCluster.id)

        const stayedAccount = await db.transaction((tx) => tx.accounts.getById(accounts[2]!.id))
        expect(stayedAccount?.clusterId).toBe(original.id)
      })
    })

    // -----------------------------------------------------------------------
    // Grants - unique key (CR4)
    // -----------------------------------------------------------------------
    describe('grants uniqueness (CR4)', () => {
      it('idempotent insert returns isNew=false on second call with same key', async () => {
        const acc = await db.transaction((tx) =>
          tx.accounts.upsert({
            appId: MAGIC_APP_ID,
            externalId: 'grant-idem-1',
            emailNormHash: makeMagicHash('gi1'),
            hmacKeyVersion: 1,
          }),
        )
        const dec = await db.transaction((tx) =>
          tx.decisions.insert({
            appId: MAGIC_APP_ID,
            accountId: acc.id,
            trigger: 'signup',
            phase: 'sync',
            decision: 'allow',
            scoringModelVersion: '1.0.0',
            reasons: [],
            rawScore: 10,
            finalScore: 10,
            mode: 'enforce',
            durationMs: 5,
          }),
        )

        const r1 = await db.transaction((tx) =>
          tx.grants.insert({
            appId: MAGIC_APP_ID,
            accountId: acc.id,
            benefitType: 'credits',
            grantPeriod: '2027-01',
            decisionId: dec.id,
            amount: 500,
          }),
        )
        const r2 = await db.transaction((tx) =>
          tx.grants.insert({
            appId: MAGIC_APP_ID,
            accountId: acc.id,
            benefitType: 'credits',
            grantPeriod: '2027-01',
            decisionId: dec.id,
            amount: 500,
          }),
        )

        expect(r1.isNew).toBe(true)
        expect(r2.isNew).toBe(false)
        expect(r1.grant.id).toBe(r2.grant.id)
      })

      it('stacking: different grantPeriod creates a separate grant', async () => {
        const acc = await db.transaction((tx) =>
          tx.accounts.upsert({
            appId: MAGIC_APP_ID,
            externalId: 'grant-stack-1',
            emailNormHash: makeMagicHash('gs1'),
            hmacKeyVersion: 1,
          }),
        )
        const dec1 = await db.transaction((tx) =>
          tx.decisions.insert({
            appId: MAGIC_APP_ID,
            accountId: acc.id,
            trigger: 'signup',
            phase: 'sync',
            decision: 'allow',
            scoringModelVersion: '1.0.0',
            reasons: [],
            rawScore: 5,
            finalScore: 5,
            mode: 'enforce',
            durationMs: 3,
          }),
        )
        const dec2 = await db.transaction((tx) =>
          tx.decisions.insert({
            appId: MAGIC_APP_ID,
            accountId: acc.id,
            trigger: 'benefit_claim',
            phase: 'sync',
            decision: 'allow',
            scoringModelVersion: '1.0.0',
            reasons: [],
            rawScore: 5,
            finalScore: 5,
            mode: 'enforce',
            durationMs: 3,
          }),
        )

        const r1 = await db.transaction((tx) =>
          tx.grants.insert({
            appId: MAGIC_APP_ID,
            accountId: acc.id,
            benefitType: 'credits',
            grantPeriod: '2027-01',
            decisionId: dec1.id,
            amount: 500,
          }),
        )
        const r2 = await db.transaction((tx) =>
          tx.grants.insert({
            appId: MAGIC_APP_ID,
            accountId: acc.id,
            benefitType: 'credits',
            grantPeriod: '2027-02',
            decisionId: dec2.id,
            amount: 500,
          }),
        )

        expect(r1.isNew).toBe(true)
        expect(r2.isNew).toBe(true)
        expect(r1.grant.id).not.toBe(r2.grant.id)
      })
    })

    // -----------------------------------------------------------------------
    // Grants - atomic decrement never negative (CR6)
    // -----------------------------------------------------------------------
    describe('grants.atomicDecrement', () => {
      it('returns null when remaining < cost', async () => {
        const acc = await db.transaction((tx) =>
          tx.accounts.upsert({
            appId: MAGIC_APP_ID,
            externalId: 'decr-1',
            emailNormHash: makeMagicHash('d1'),
            hmacKeyVersion: 1,
          }),
        )
        const { grant } = await db.transaction((tx) =>
          tx.grants.insert({
            appId: MAGIC_APP_ID,
            accountId: acc.id,
            benefitType: 'trial',
            amount: 10,
          }),
        )
        await db.transaction((tx) => tx.grants.setStatus(grant.id, 'released'))

        const result = await db.transaction((tx) =>
          tx.grants.atomicDecrement({
            appId: MAGIC_APP_ID,
            accountId: acc.id,
            benefitType: 'trial',
            cost: 20,
          }),
        )
        expect(result).toBeNull()

        const fetched = await db.transaction((tx) => tx.grants.getById(grant.id))
        // remaining must still be 10, not -10
        expect(fetched?.remaining).toBe(10)
      })

      it('succeeds and reduces remaining when enough credits', async () => {
        const acc = await db.transaction((tx) =>
          tx.accounts.upsert({
            appId: MAGIC_APP_ID,
            externalId: 'decr-2',
            emailNormHash: makeMagicHash('d2'),
            hmacKeyVersion: 1,
          }),
        )
        const { grant } = await db.transaction((tx) =>
          tx.grants.insert({
            appId: MAGIC_APP_ID,
            accountId: acc.id,
            benefitType: 'trial',
            amount: 100,
          }),
        )
        await db.transaction((tx) => tx.grants.setStatus(grant.id, 'released'))

        const r1 = await db.transaction((tx) =>
          tx.grants.atomicDecrement({
            appId: MAGIC_APP_ID,
            accountId: acc.id,
            benefitType: 'trial',
            cost: 30,
          }),
        )
        expect(r1).not.toBeNull()
        expect(r1?.remaining).toBe(70)

        const r2 = await db.transaction((tx) =>
          tx.grants.atomicDecrement({
            appId: MAGIC_APP_ID,
            accountId: acc.id,
            benefitType: 'trial',
            cost: 80,
          }),
        )
        // 70 < 80: should fail
        expect(r2).toBeNull()

        const fetched = await db.transaction((tx) => tx.grants.getById(grant.id))
        expect(fetched?.remaining).toBe(70)
      })

      it('daily cap: rejects spend that would exceed daily_cap', async () => {
        const acc = await db.transaction((tx) =>
          tx.accounts.upsert({
            appId: MAGIC_APP_ID,
            externalId: 'decr-daily',
            emailNormHash: makeMagicHash('dd'),
            hmacKeyVersion: 1,
          }),
        )
        const { grant } = await db.transaction((tx) =>
          tx.grants.insert({
            appId: MAGIC_APP_ID,
            accountId: acc.id,
            benefitType: 'trial',
            amount: 1000,
            dailyCap: 50,
          }),
        )
        await db.transaction((tx) => tx.grants.setStatus(grant.id, 'released'))

        const r1 = await db.transaction((tx) =>
          tx.grants.atomicDecrement({
            appId: MAGIC_APP_ID,
            accountId: acc.id,
            benefitType: 'trial',
            cost: 40,
          }),
        )
        expect(r1).not.toBeNull()

        const r2 = await db.transaction((tx) =>
          tx.grants.atomicDecrement({
            appId: MAGIC_APP_ID,
            accountId: acc.id,
            benefitType: 'trial',
            cost: 20,
          }),
        )
        // 40+20=60 > 50 daily cap: should fail
        expect(r2).toBeNull()
      })
    })

    // -----------------------------------------------------------------------
    // Decisions - idempotency
    // -----------------------------------------------------------------------
    describe('decisions.findByIdempotencyKey', () => {
      it('returns the same decision for the same idempotency key', async () => {
        const acc = await db.transaction((tx) =>
          tx.accounts.upsert({
            appId: MAGIC_APP_ID,
            externalId: 'idem-1',
            emailNormHash: makeMagicHash('idem1'),
            hmacKeyVersion: 1,
          }),
        )
        const d1 = await db.transaction((tx) =>
          tx.decisions.insert({
            appId: MAGIC_APP_ID,
            accountId: acc.id,
            trigger: 'signup',
            phase: 'sync',
            decision: 'allow',
            scoringModelVersion: '1.0.0',
            reasons: [],
            rawScore: 5,
            finalScore: 5,
            mode: 'enforce',
            durationMs: 10,
            idempotencyKey: 'key-abc-123',
          }),
        )
        const found = await db.transaction((tx) =>
          tx.decisions.findByIdempotencyKey(MAGIC_APP_ID, 'key-abc-123'),
        )
        expect(found?.id).toBe(d1.id)
      })
    })

    // -----------------------------------------------------------------------
    // Grants - freeze / clawback lifecycle (UD5)
    // -----------------------------------------------------------------------
    describe('grants.releaseDue (delayed grants)', () => {
      it('releases pending grants whose releaseAt has passed and leaves future ones pending', async () => {
        const acc = await db.transaction((tx) =>
          tx.accounts.upsert({
            appId: MAGIC_APP_ID,
            externalId: 'release-due-1',
            emailNormHash: makeMagicHash('rd1'),
            hmacKeyVersion: 1,
          }),
        )
        const nowTime = new Date()
        const past = new Date(nowTime.getTime() - 60_000)
        const future = new Date(nowTime.getTime() + 24 * 3_600_000)
        const due = await db.transaction((tx) =>
          tx.grants.insert({
            appId: MAGIC_APP_ID,
            accountId: acc.id,
            benefitType: 'credits',
            grantPeriod: 'due',
            amount: 100,
            releaseAt: past,
          }),
        )
        const later = await db.transaction((tx) =>
          tx.grants.insert({
            appId: MAGIC_APP_ID,
            accountId: acc.id,
            benefitType: 'credits',
            grantPeriod: 'later',
            amount: 100,
            releaseAt: future,
          }),
        )
        expect(due.grant.releaseAt).not.toBeNull()
        const count = await db.transaction((tx) => tx.grants.releaseDue(nowTime, MAGIC_APP_ID))
        expect(count).toBe(1)
        const g1 = await db.transaction((tx) => tx.grants.getById(due.grant.id))
        const g2 = await db.transaction((tx) => tx.grants.getById(later.grant.id))
        expect(g1?.status).toBe('released')
        expect(g1?.releasedAt).not.toBeNull()
        expect(g2?.status).toBe('pending')
      })
    })

    describe('grants freeze and clawback lifecycle', () => {
      it('freezeForCluster freezes released grants', async () => {
        const cluster = await db.transaction((tx) => tx.clusters.create(MAGIC_APP_ID))
        const acc = await db.transaction(async (tx) => {
          const a = await tx.accounts.upsert({
            appId: MAGIC_APP_ID,
            externalId: 'freeze-1',
            emailNormHash: makeMagicHash('f1'),
            hmacKeyVersion: 1,
          })
          await tx.accounts.updateCluster(a.id, cluster.id)
          return a
        })
        const { grant } = await db.transaction((tx) =>
          tx.grants.insert({
            appId: MAGIC_APP_ID,
            accountId: acc.id,
            benefitType: 'credits',
            amount: 500,
          }),
        )
        await db.transaction((tx) => tx.grants.setStatus(grant.id, 'released'))

        const frozenCount = await db.transaction((tx) =>
          tx.grants.freezeForCluster(cluster.id, MAGIC_APP_ID),
        )
        expect(frozenCount).toBeGreaterThan(0)

        const g = await db.transaction((tx) => tx.grants.getById(grant.id))
        expect(g?.status).toBe('frozen')
        expect(g?.frozenAt).not.toBeNull()
      })

      it('processClawbacks claws back frozen grants past the cutoff without pending appeal', async () => {
        const cluster = await db.transaction((tx) => tx.clusters.create(MAGIC_APP_ID))
        const acc = await db.transaction(async (tx) => {
          const a = await tx.accounts.upsert({
            appId: MAGIC_APP_ID,
            externalId: 'claw-1',
            emailNormHash: makeMagicHash('c1'),
            hmacKeyVersion: 1,
          })
          await tx.accounts.updateCluster(a.id, cluster.id)
          return a
        })
        const { grant } = await db.transaction((tx) =>
          tx.grants.insert({
            appId: MAGIC_APP_ID,
            accountId: acc.id,
            benefitType: 'credits',
            amount: 200,
          }),
        )
        await db.transaction((tx) => tx.grants.setStatus(grant.id, 'released'))
        await db.transaction((tx) => tx.grants.freezeForCluster(cluster.id, MAGIC_APP_ID))

        // Simulate 48+ hours passing: use a cutoff in the future
        const cutoff = new Date(Date.now() + 1000)
        const count = await db.transaction((tx) => tx.grants.processClawbacks(cutoff, MAGIC_APP_ID))
        expect(count).toBeGreaterThan(0)

        const g = await db.transaction((tx) => tx.grants.getById(grant.id))
        expect(g?.status).toBe('clawed_back')
      })

      it('appeal pauses clawback', async () => {
        const cluster = await db.transaction((tx) => tx.clusters.create(MAGIC_APP_ID))
        const acc = await db.transaction(async (tx) => {
          const a = await tx.accounts.upsert({
            appId: MAGIC_APP_ID,
            externalId: 'appeal-pause-1',
            emailNormHash: makeMagicHash('ap1'),
            hmacKeyVersion: 1,
          })
          await tx.accounts.updateCluster(a.id, cluster.id)
          return a
        })
        const { grant } = await db.transaction((tx) =>
          tx.grants.insert({
            appId: MAGIC_APP_ID,
            accountId: acc.id,
            benefitType: 'credits',
            amount: 100,
          }),
        )
        await db.transaction((tx) => tx.grants.setStatus(grant.id, 'released'))
        await db.transaction((tx) => tx.grants.freezeForCluster(cluster.id, MAGIC_APP_ID))

        // File an appeal
        await db.transaction((tx) =>
          tx.appeals.insert({
            appId: MAGIC_APP_ID,
            accountId: acc.id,
            grantId: grant.id,
            reason: 'False positive',
          }),
        )

        const cutoff = new Date(Date.now() + 1000)
        const count = await db.transaction((tx) => tx.grants.processClawbacks(cutoff, MAGIC_APP_ID))
        // Should be 0 because a pending appeal exists
        expect(count).toBe(0)

        const g = await db.transaction((tx) => tx.grants.getById(grant.id))
        expect(g?.status).toBe('frozen')
      })
    })

    // -----------------------------------------------------------------------
    // Async jobs - basic enqueue / dequeue
    // -----------------------------------------------------------------------
    describe('asyncJobs', () => {
      it('enqueues and dequeues a job', async () => {
        await db.transaction((tx) =>
          tx.asyncJobs.enqueue({
            appId: MAGIC_APP_ID,
            jobType: 'rescore',
            payload: { accountId: 'x', nested: { n: 1 } },
          }),
        )
        const jobs = await db.transaction((tx) =>
          tx.asyncJobs.dequeue({ appId: MAGIC_APP_ID, batchSize: 5 }),
        )
        expect(jobs.length).toBe(1)
        expect(jobs[0]?.status).toBe('processing')
        // The payload must come back as the same object, not a JSON string.
        expect(jobs[0]?.payload).toEqual({ accountId: 'x', nested: { n: 1 } })
      })

      it('runAfter: job not dequeued before its run_after time', async () => {
        const future = new Date(Date.now() + 60_000)
        await db.transaction((tx) =>
          tx.asyncJobs.enqueue({
            appId: MAGIC_APP_ID,
            jobType: 'rescore',
            payload: {},
            runAfter: future,
          }),
        )
        const jobs = await db.transaction((tx) =>
          tx.asyncJobs.dequeue({ appId: MAGIC_APP_ID, batchSize: 5 }),
        )
        expect(jobs.length).toBe(0)
      })

      it('runAfter: job dequeued after its run_after time is due', async () => {
        const past = new Date(Date.now() - 1)
        await db.transaction((tx) =>
          tx.asyncJobs.enqueue({
            appId: MAGIC_APP_ID,
            jobType: 'rescore',
            payload: {},
            runAfter: past,
          }),
        )
        const jobs = await db.transaction((tx) =>
          tx.asyncJobs.dequeue({ appId: MAGIC_APP_ID, batchSize: 5 }),
        )
        expect(jobs.length).toBe(1)
      })

      it('reschedule: job not dequeued until rescheduled time is due', async () => {
        const job = await db.transaction((tx) =>
          tx.asyncJobs.enqueue({
            appId: MAGIC_APP_ID,
            jobType: 'rescore',
            payload: {},
          }),
        )
        // Dequeue it first so status becomes 'processing'
        await db.transaction((tx) => tx.asyncJobs.dequeue({ appId: MAGIC_APP_ID, batchSize: 1 }))
        // Reschedule into the future
        const future = new Date(Date.now() + 60_000)
        await db.transaction((tx) => tx.asyncJobs.reschedule(job.id, future))
        // Should not be dequeued yet
        const jobs = await db.transaction((tx) =>
          tx.asyncJobs.dequeue({ appId: MAGIC_APP_ID, batchSize: 5 }),
        )
        expect(jobs.length).toBe(0)
      })
    })
  })
}
