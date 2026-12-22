/**
 * Builds a Tx object from a QueryRunner.
 *
 * This is the core of the DatabasePort implementation. Each method maps to
 * one or more SQL queries using parameterized statements (no string interpolation
 * of user data).
 *
 * Design:
 * - No session advisory locks (pg_advisory_xact_lock only, transaction-scoped)
 * - No prepared statements (safe for PgBouncer transaction mode)
 * - No LISTEN/NOTIFY
 * - Atomic decrement uses a single UPDATE ... WHERE remaining >= cost RETURNING
 */

import type {
  Account,
  AccountStatus,
  Appeal,
  AppealStatus,
  AsyncJob,
  AsyncJobStatus,
  AtomicDecrementParams,
  AtomicDecrementResult,
  ChallengeToken,
  Cluster,
  ClusterStatus,
  DatabasePort,
  Decision,
  DecisionTier,
  DequeueOptions,
  EnqueueJobData,
  Grant,
  GrantStatus,
  InsertAppealData,
  InsertAuditData,
  InsertChallengeTokenData,
  InsertDecisionData,
  InsertGrantData,
  McpAuditEntry,
  MergeLogEntry,
  RetentionConfig,
  Signal,
  SignalType,
  SweepLease,
  Tx,
  UpsertAccountData,
  UpsertSignalData,
} from '@freemium-guard/shared'
import { MERGE_RECHECK_MINUTES, SIGNAL_LAST_SEEN_THROTTLE_HOURS } from '@freemium-guard/shared'
import {
  mapAccount,
  mapAppeal,
  mapAsyncJob,
  mapAudit,
  mapChallenge,
  mapCluster,
  mapDecision,
  mapGrant,
  mapMergeLog,
  mapRetentionConfig,
  mapSignal,
  mapSweepLease,
} from './mappers.js'
import type { QueryRunner } from './runner.js'

const S = 'freemium_guard' // schema shorthand

/** Throws if the array has no first element (unexpected empty RETURNING *). */
function requireRow<T>(rows: T[], ctx: string): T {
  const row = rows[0]
  if (row === undefined) throw new Error(`db: expected row in ${ctx}`)
  return row
}

export function buildTx(runner: QueryRunner): Tx {
  return {
    // -------------------------------------------------------------------------
    // Accounts
    // -------------------------------------------------------------------------
    accounts: {
      async upsert(data: UpsertAccountData): Promise<Account> {
        const rows = await runner.query(
          `INSERT INTO ${S}.fg_accounts
            (app_id, external_id, provider, provider_sub, email_norm_hash, phone_hash, hmac_key_version)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (app_id, external_id) DO UPDATE SET
             email_norm_hash = EXCLUDED.email_norm_hash,
             phone_hash = COALESCE(EXCLUDED.phone_hash, ${S}.fg_accounts.phone_hash),
             provider = COALESCE(EXCLUDED.provider, ${S}.fg_accounts.provider),
             provider_sub = COALESCE(EXCLUDED.provider_sub, ${S}.fg_accounts.provider_sub),
             hmac_key_version = EXCLUDED.hmac_key_version,
             updated_at = now()
           RETURNING *`,
          [
            data.appId,
            data.externalId,
            data.provider ?? null,
            data.providerSub ?? null,
            data.emailNormHash,
            data.phoneHash ?? null,
            data.hmacKeyVersion,
          ],
        )
        return mapAccount(requireRow(rows, 'upsert account'))
      },

      async getById(id: string): Promise<Account | null> {
        const rows = await runner.query(`SELECT * FROM ${S}.fg_accounts WHERE id = $1`, [id])
        return rows[0] ? mapAccount(rows[0]) : null
      },

      async getByExternalId(appId: string, externalId: string): Promise<Account | null> {
        const rows = await runner.query(
          `SELECT * FROM ${S}.fg_accounts WHERE app_id = $1 AND external_id = $2`,
          [appId, externalId],
        )
        return rows[0] ? mapAccount(rows[0]) : null
      },

      async updateCluster(accountId: string, clusterId: string | null): Promise<void> {
        await runner.query(
          `UPDATE ${S}.fg_accounts SET cluster_id = $1, updated_at = now() WHERE id = $2`,
          [clusterId, accountId],
        )
      },

      async updateRiskScore(accountId: string, score: number, tier: DecisionTier): Promise<void> {
        await runner.query(
          `UPDATE ${S}.fg_accounts SET risk_score = $1, risk_tier = $2, updated_at = now() WHERE id = $3`,
          [score, tier, accountId],
        )
      },

      async setStatus(accountId: string, status: AccountStatus): Promise<void> {
        await runner.query(
          `UPDATE ${S}.fg_accounts SET status = $1, updated_at = now() WHERE id = $2`,
          [status, accountId],
        )
      },

      async listByEmailHash(appId: string, emailNormHash: string): Promise<Account[]> {
        const rows = await runner.query(
          `SELECT * FROM ${S}.fg_accounts WHERE app_id = $1 AND email_norm_hash = $2`,
          [appId, emailNormHash],
        )
        return rows.map(mapAccount)
      },
    },

    // -------------------------------------------------------------------------
    // Signals
    // -------------------------------------------------------------------------
    signals: {
      async upsert(data: UpsertSignalData): Promise<Signal> {
        const throttleHours = SIGNAL_LAST_SEEN_THROTTLE_HOURS
        const rows = await runner.query(
          `INSERT INTO ${S}.fg_signals
            (app_id, account_id, signal_type, value_hash, value_meta, confidence, link_tier, source, linkable, hmac_key_version)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
           ON CONFLICT (app_id, signal_type, value_hash, account_id) DO UPDATE SET
             seen_count = ${S}.fg_signals.seen_count + 1,
             last_seen = CASE
               WHEN ${S}.fg_signals.last_seen < now() - ($11 || ' hours')::interval
               THEN now()
               ELSE ${S}.fg_signals.last_seen
             END
           RETURNING *`,
          [
            data.appId,
            data.accountId,
            data.signalType,
            data.valueHash,
            data.valueMeta ? JSON.stringify(data.valueMeta) : null,
            data.confidence,
            data.linkTier,
            data.source,
            data.linkable,
            data.hmacKeyVersion,
            throttleHours.toString(),
          ],
        )
        return mapSignal(requireRow(rows, 'upsert signal'))
      },

      async findCoSharing(
        appId: string,
        signalType: SignalType,
        valueHash: string,
        limit: number,
      ): Promise<Array<{ accountId: string }>> {
        // CR7: subquery LIMIT form for early termination at cap+1
        const rows = await runner.query(
          `SELECT account_id FROM (
             SELECT account_id FROM ${S}.fg_signals
             WHERE app_id = $1 AND signal_type = $2 AND value_hash = $3
             LIMIT $4
           ) sub`,
          [appId, signalType, valueHash, limit],
        )
        return rows.map((r) => ({ accountId: String(r.account_id) }))
      },

      async countBurst(
        appId: string,
        signalType: SignalType,
        valueHash: string,
        windowSeconds: number,
      ): Promise<number> {
        const rows = await runner.query(
          `SELECT count(*) AS cnt FROM ${S}.fg_signals
           WHERE app_id = $1 AND signal_type = $2 AND value_hash = $3
             AND first_seen > now() - ($4 || ' seconds')::interval`,
          [appId, signalType, valueHash, windowSeconds.toString()],
        )
        return Number((rows[0] as { cnt: unknown })?.cnt ?? 0)
      },

      async upsertMany(data: UpsertSignalData[]): Promise<Signal[]> {
        if (data.length === 0) return []
        // Build a multi-row VALUES clause. 10 params per row.
        // The throttle window is a compile-time constant (6 h) so it is safe to
        // interpolate it directly into the SQL rather than pass as a parameter.
        const throttleHours = SIGNAL_LAST_SEEN_THROTTLE_HOURS
        const params: unknown[] = []
        const valueClauses: string[] = []
        for (const d of data) {
          const base = params.length + 1
          valueClauses.push(
            `($${base}, $${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}, $${base + 8}, $${base + 9})`,
          )
          params.push(
            d.appId,
            d.accountId,
            d.signalType,
            d.valueHash,
            d.valueMeta ? JSON.stringify(d.valueMeta) : null,
            d.confidence,
            d.linkTier,
            d.source,
            d.linkable,
            d.hmacKeyVersion,
          )
        }
        const rows = await runner.query(
          `INSERT INTO ${S}.fg_signals
            (app_id, account_id, signal_type, value_hash, value_meta, confidence, link_tier, source, linkable, hmac_key_version)
           VALUES ${valueClauses.join(', ')}
           ON CONFLICT (app_id, signal_type, value_hash, account_id) DO UPDATE SET
             seen_count = ${S}.fg_signals.seen_count + 1,
             last_seen = CASE
               WHEN ${S}.fg_signals.last_seen < now() - ('${throttleHours} hours')::interval
               THEN now()
               ELSE ${S}.fg_signals.last_seen
             END
           RETURNING *`,
          params,
        )
        return rows.map(mapSignal)
      },

      async findCoSharingMany(
        appId: string,
        queries: Array<{ signalType: SignalType; valueHash: string; limit: number }>,
      ): Promise<Map<string, Array<{ accountId: string }>>> {
        const result = new Map<string, Array<{ accountId: string }>>()
        if (queries.length === 0) return result
        const signalTypes = queries.map((q) => q.signalType)
        const valueHashes = queries.map((q) => q.valueHash)
        const limits = queries.map((q) => q.limit)
        // ROW_NUMBER with per-group LIMIT: returns at most lim rows per (st, vh).
        const rows = await runner.query(
          `SELECT st, vh, account_id
           FROM (
             SELECT q.st, q.vh, s.account_id, q.lim,
               ROW_NUMBER() OVER (PARTITION BY q.st, q.vh ORDER BY s.ctid) AS rn
             FROM UNNEST($2::text[], $3::text[], $4::int[]) AS q(st, vh, lim)
             JOIN ${S}.fg_signals s
               ON s.app_id = $1 AND s.signal_type = q.st AND s.value_hash = q.vh
           ) sub
           WHERE rn <= lim`,
          [appId, signalTypes, valueHashes, limits],
        )
        for (const row of rows) {
          const key = `${row.st}:${row.vh}`
          const arr = result.get(key) ?? []
          arr.push({ accountId: String(row.account_id) })
          result.set(key, arr)
        }
        return result
      },

      async countBurstMany(
        appId: string,
        signals: Array<{ signalType: SignalType; valueHash: string }>,
        windowSeconds: number,
      ): Promise<Map<string, number>> {
        const result = new Map<string, number>()
        if (signals.length === 0) return result
        const signalTypes = signals.map((s) => s.signalType)
        const valueHashes = signals.map((s) => s.valueHash)
        const rows = await runner.query(
          `SELECT q.st, q.vh, COUNT(s.id) AS cnt
           FROM UNNEST($2::text[], $3::text[]) AS q(st, vh)
           LEFT JOIN ${S}.fg_signals s
             ON s.app_id = $1
             AND s.signal_type = q.st
             AND s.value_hash = q.vh
             AND s.first_seen > now() - ($4::text || ' seconds')::interval
           GROUP BY q.st, q.vh`,
          [appId, signalTypes, valueHashes, windowSeconds.toString()],
        )
        for (const row of rows) {
          const count = Number((row as { cnt: unknown }).cnt ?? 0)
          if (count > 0) result.set(`${row.st}:${row.vh}`, count)
        }
        return result
      },

      async getByAccount(accountId: string): Promise<Signal[]> {
        const rows = await runner.query(`SELECT * FROM ${S}.fg_signals WHERE account_id = $1`, [
          accountId,
        ])
        return rows.map(mapSignal)
      },
    },

    // -------------------------------------------------------------------------
    // Advisory locks (transaction-scoped, pooler-safe)
    // -------------------------------------------------------------------------
    locks: {
      async hardSignal(appId: string, signalKey: string): Promise<void> {
        // Two-slot form: app-scoped lock prevents cross-app contention on shared databases.
        // hashtext() returns int4; both slots fit the int4 form of pg_advisory_xact_lock.
        await runner.query(`SELECT pg_advisory_xact_lock(hashtext($1)::int, hashtext($2)::int)`, [
          appId,
          signalKey,
        ])
      },
      async hardSignalMany(appId: string, signalKeys: string[]): Promise<void> {
        if (signalKeys.length === 0) return
        // signalKeys must be pre-sorted by the caller (deadlock prevention).
        // UNNEST preserves array order so locks are acquired in stable order.
        await runner.query(
          `SELECT pg_advisory_xact_lock(hashtext($1)::int, hashtext(key)::int)
           FROM UNNEST($2::text[]) AS key`,
          [appId, signalKeys],
        )
      },
    },

    // -------------------------------------------------------------------------
    // Clusters
    // -------------------------------------------------------------------------
    clusters: {
      async create(appId: string): Promise<Cluster> {
        const rows = await runner.query(
          `INSERT INTO ${S}.fg_clusters (app_id) VALUES ($1) RETURNING *`,
          [appId],
        )
        return mapCluster(requireRow(rows, 'upsert cluster'))
      },

      async getById(id: string): Promise<Cluster | null> {
        const rows = await runner.query(`SELECT * FROM ${S}.fg_clusters WHERE id = $1`, [id])
        return rows[0] ? mapCluster(rows[0]) : null
      },

      async merge(
        fromId: string,
        intoId: string,
        appId: string,
        triggerSignal: SignalType,
      ): Promise<void> {
        // Move all accounts from fromId cluster to intoId
        await runner.query(
          `UPDATE ${S}.fg_accounts
           SET cluster_id = $1, updated_at = now()
           WHERE cluster_id = $2`,
          [intoId, fromId],
        )

        // Update intoId member count: add fromId's count
        await runner.query(
          `UPDATE ${S}.fg_clusters c1
           SET member_count = c1.member_count + c2.member_count,
               updated_at = now()
           FROM ${S}.fg_clusters c2
           WHERE c1.id = $1 AND c2.id = $2`,
          [intoId, fromId],
        )

        // Delete the source cluster
        await runner.query(`DELETE FROM ${S}.fg_clusters WHERE id = $1`, [fromId])

        // Record merge in merge_log (CR2)
        await runner.query(
          `INSERT INTO ${S}.fg_merge_log
            (app_id, cluster_a, cluster_b, merged_into, trigger_signal)
           VALUES ($1, $2, $3, $4, $5)`,
          [appId, fromId, intoId, intoId, triggerSignal],
        )
      },

      async updateStatus(id: string, status: ClusterStatus): Promise<void> {
        await runner.query(
          `UPDATE ${S}.fg_clusters
           SET status = $1,
               frozen_at = CASE WHEN $1 = 'frozen' THEN now() ELSE frozen_at END,
               updated_at = now()
           WHERE id = $2`,
          [status, id],
        )
      },

      async getForAccount(accountId: string): Promise<Cluster | null> {
        const rows = await runner.query(
          `SELECT c.* FROM ${S}.fg_clusters c
           JOIN ${S}.fg_accounts a ON a.cluster_id = c.id
           WHERE a.id = $1`,
          [accountId],
        )
        return rows[0] ? mapCluster(rows[0]) : null
      },

      async list(
        appId: string,
        options?: { status?: ClusterStatus; limit?: number; offset?: number },
      ): Promise<Cluster[]> {
        const limit = options?.limit ?? 100
        const offset = options?.offset ?? 0
        if (options?.status) {
          const rows = await runner.query(
            `SELECT * FROM ${S}.fg_clusters
             WHERE app_id = $1 AND status = $2
             ORDER BY created_at
             LIMIT $3 OFFSET $4`,
            [appId, options.status, limit, offset],
          )
          return rows.map(mapCluster)
        }
        const rows = await runner.query(
          `SELECT * FROM ${S}.fg_clusters
           WHERE app_id = $1
           ORDER BY created_at
           LIMIT $2 OFFSET $3`,
          [appId, limit, offset],
        )
        return rows.map(mapCluster)
      },

      async listMembers(clusterId: string): Promise<Account[]> {
        const rows = await runner.query(
          `SELECT * FROM ${S}.fg_accounts WHERE cluster_id = $1 ORDER BY created_at`,
          [clusterId],
        )
        return rows.map(mapAccount)
      },

      async split(clusterId: string, accountIds: string[], appId: string): Promise<Cluster> {
        // Create new cluster
        const newRows = await runner.query(
          `INSERT INTO ${S}.fg_clusters (app_id, member_count) VALUES ($1, $2) RETURNING *`,
          [appId, accountIds.length],
        )
        const newCluster = mapCluster(requireRow(newRows, 'split cluster'))

        // Move the specified accounts to the new cluster
        // Use $1 = ANY($2::uuid[]) for the array of IDs
        await runner.query(
          `UPDATE ${S}.fg_accounts
           SET cluster_id = $1, updated_at = now()
           WHERE id = ANY($2::uuid[]) AND cluster_id = $3`,
          [newCluster.id, accountIds, clusterId],
        )

        // Reduce the original cluster's count
        await runner.query(
          `UPDATE ${S}.fg_clusters
           SET member_count = GREATEST(member_count - $1, 0),
               updated_at = now()
           WHERE id = $2`,
          [accountIds.length, clusterId],
        )

        return newCluster
      },
    },

    // -------------------------------------------------------------------------
    // Merge log
    // -------------------------------------------------------------------------
    mergeLog: {
      async insert(
        entry: Omit<MergeLogEntry, 'id' | 'mergedAt' | 'recheckedAt'>,
      ): Promise<MergeLogEntry> {
        const rows = await runner.query(
          `INSERT INTO ${S}.fg_merge_log
            (app_id, cluster_a, cluster_b, merged_into, trigger_signal)
           VALUES ($1, $2, $3, $4, $5)
           RETURNING *`,
          [entry.appId, entry.clusterA, entry.clusterB, entry.mergedInto, entry.triggerSignal],
        )
        return mapMergeLog(requireRow(rows, 'insert merge log'))
      },

      async getPendingRecheck(
        appId: string,
        minutes = MERGE_RECHECK_MINUTES,
      ): Promise<MergeLogEntry[]> {
        const rows = await runner.query(
          `SELECT * FROM ${S}.fg_merge_log
           WHERE app_id = $1
             AND rechecked_at IS NULL
             AND merged_at > now() - ($2 || ' minutes')::interval
           ORDER BY merged_at`,
          [appId, minutes.toString()],
        )
        return rows.map(mapMergeLog)
      },

      async markRechecked(id: string): Promise<void> {
        await runner.query(`UPDATE ${S}.fg_merge_log SET rechecked_at = now() WHERE id = $1`, [id])
      },

      async listByCluster(clusterId: string): Promise<MergeLogEntry[]> {
        const rows = await runner.query(
          `SELECT * FROM ${S}.fg_merge_log
           WHERE cluster_a = $1 OR cluster_b = $1
           ORDER BY merged_at ASC`,
          [clusterId],
        )
        return rows.map(mapMergeLog)
      },
    },

    // -------------------------------------------------------------------------
    // Decisions
    // -------------------------------------------------------------------------
    decisions: {
      async insert(data: InsertDecisionData): Promise<Decision> {
        const rows = await runner.query(
          `INSERT INTO ${S}.fg_decisions
            (app_id, account_id, trigger, phase, decision, scoring_model_version,
             reasons, raw_score, final_score, credit_policy, mode, failure_mode,
             idempotency_key, duration_ms)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
           RETURNING *`,
          [
            data.appId,
            data.accountId,
            data.trigger,
            data.phase,
            data.decision,
            data.scoringModelVersion,
            JSON.stringify(data.reasons),
            data.rawScore,
            data.finalScore,
            data.creditPolicy ? JSON.stringify(data.creditPolicy) : null,
            data.mode,
            data.failureMode ?? null,
            data.idempotencyKey ?? null,
            data.durationMs,
          ],
        )
        return mapDecision(requireRow(rows, 'insert decision'))
      },

      async findByIdempotencyKey(appId: string, key: string): Promise<Decision | null> {
        const rows = await runner.query(
          `SELECT * FROM ${S}.fg_decisions
           WHERE app_id = $1 AND idempotency_key = $2
           ORDER BY created_at DESC LIMIT 1`,
          [appId, key],
        )
        return rows[0] ? mapDecision(rows[0]) : null
      },

      async getById(id: string): Promise<Decision | null> {
        const rows = await runner.query(`SELECT * FROM ${S}.fg_decisions WHERE id = $1`, [id])
        return rows[0] ? mapDecision(rows[0]) : null
      },

      async list(params: {
        appId: string
        mode?: string
        since: Date
        until?: Date
        limit?: number
        cursor?: string
      }): Promise<{ decisions: Decision[]; nextCursor: string | null }> {
        const until = params.until ?? new Date()
        const limit = params.limit ?? 50
        const extraParams: unknown[] = [params.appId, params.since, until, limit + 1]

        let modeClause = ''
        if (params.mode) {
          extraParams.push(params.mode)
          modeClause = `AND mode = $${extraParams.length}`
        }

        let cursorClause = ''
        if (params.cursor) {
          extraParams.push(params.cursor)
          cursorClause = `AND (created_at, id) > (
            SELECT created_at, id FROM ${S}.fg_decisions WHERE id = $${extraParams.length}
          )`
        }

        const rows = await runner.query(
          `SELECT * FROM ${S}.fg_decisions
           WHERE app_id = $1
             AND created_at >= $2
             AND created_at <= $3
             ${modeClause}
             ${cursorClause}
           ORDER BY created_at ASC, id ASC
           LIMIT $4`,
          extraParams,
        )

        const all = rows.map(mapDecision)
        const hasMore = all.length > limit
        const page = hasMore ? all.slice(0, limit) : all
        const nextCursor = hasMore ? (page[page.length - 1]?.id ?? null) : null
        return { decisions: page, nextCursor }
      },
    },

    // -------------------------------------------------------------------------
    // Grants
    // -------------------------------------------------------------------------
    grants: {
      async insert(data: InsertGrantData): Promise<{ grant: Grant; isNew: boolean }> {
        // ON CONFLICT DO NOTHING against the unique expression index
        const inserted = await runner.query(
          `INSERT INTO ${S}.fg_grants
            (app_id, account_id, benefit_type, grant_period, amount, currency,
             daily_cap, model_tier, expires_at, decision_id, remaining, release_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $5, $11)
           ON CONFLICT DO NOTHING
           RETURNING *`,
          [
            data.appId,
            data.accountId,
            data.benefitType,
            data.grantPeriod ?? null,
            data.amount,
            data.currency ?? 'credits',
            data.dailyCap ?? null,
            data.modelTier ?? null,
            data.expiresAt ?? null,
            data.decisionId ?? null,
            data.releaseAt ?? null,
          ],
        )

        if (inserted.length > 0) {
          return { grant: mapGrant(requireRow(inserted, 'insert grant')), isNew: true }
        }

        // Row already exists: fetch it by the same unique key
        const existing = await runner.query(
          `SELECT * FROM ${S}.fg_grants
           WHERE app_id = $1
             AND account_id = $2
             AND benefit_type = $3
             AND COALESCE(grant_period, '') = COALESCE($4, '')
             AND COALESCE(decision_id::text, '') = COALESCE($5::text, '')
           LIMIT 1`,
          [
            data.appId,
            data.accountId,
            data.benefitType,
            data.grantPeriod ?? null,
            data.decisionId ?? null,
          ],
        )
        return { grant: mapGrant(requireRow(existing, 'fetch existing grant')), isNew: false }
      },

      async getActive(appId: string, accountId: string, benefitType: string): Promise<Grant[]> {
        const rows = await runner.query(
          `SELECT * FROM ${S}.fg_grants
           WHERE app_id = $1 AND account_id = $2 AND benefit_type = $3 AND status = 'released'`,
          [appId, accountId, benefitType],
        )
        return rows.map(mapGrant)
      },

      /**
       * CR6: Atomic decrement.
       * Single UPDATE with remaining >= cost guard: credits can NEVER go negative.
       * daily_spent resets when daily_spent_date changes (date rollover).
       * daily_cap enforcement: reject if spend would exceed cap.
       */
      async atomicDecrement(params: AtomicDecrementParams): Promise<AtomicDecrementResult | null> {
        const rows = await runner.query(
          `UPDATE ${S}.fg_grants
           SET remaining = remaining - $4,
               daily_spent = CASE
                 WHEN daily_spent_date = CURRENT_DATE THEN daily_spent + $4
                 ELSE $4
               END,
               daily_spent_date = CURRENT_DATE
           WHERE app_id = $1
             AND account_id = $2
             AND benefit_type = $3
             AND status = 'released'
             AND remaining >= $4
             AND (expires_at IS NULL OR expires_at > now())
             AND (
               daily_cap IS NULL
               OR (daily_spent_date = CURRENT_DATE AND daily_spent + $4 <= daily_cap)
               OR (daily_spent_date IS DISTINCT FROM CURRENT_DATE AND $4 <= daily_cap)
             )
           RETURNING remaining, daily_spent, daily_cap`,
          [params.appId, params.accountId, params.benefitType, params.cost],
        )
        if (rows.length === 0) return null
        const row = requireRow(rows, 'atomic decrement')
        return {
          remaining: Number(row.remaining),
          dailySpent: Number(row.daily_spent),
          dailyCap: row.daily_cap != null ? Number(row.daily_cap) : null,
        }
      },

      async freezeForCluster(clusterId: string, appId: string): Promise<number> {
        const rows = await runner.query(
          `UPDATE ${S}.fg_grants g
           SET status = 'frozen', frozen_at = now()
           FROM ${S}.fg_accounts a
           WHERE g.account_id = a.id
             AND a.cluster_id = $1
             AND g.app_id = $2
             AND g.status IN ('released', 'pending')
             AND (g.status = 'pending' OR g.remaining > 0)
           RETURNING g.id`,
          [clusterId, appId],
        )
        return rows.length
      },

      async unfreezeForCluster(clusterId: string): Promise<number> {
        const rows = await runner.query(
          `UPDATE ${S}.fg_grants g
           SET status = 'released', frozen_at = NULL, released_at = now()
           FROM ${S}.fg_accounts a
           WHERE g.account_id = a.id
             AND a.cluster_id = $1
             AND g.status = 'frozen'
           RETURNING g.id`,
          [clusterId],
        )
        return rows.length
      },

      async unfreeze(grantId: string): Promise<void> {
        await runner.query(
          `UPDATE ${S}.fg_grants
           SET status = 'released', frozen_at = NULL, released_at = now()
           WHERE id = $1 AND status = 'frozen'`,
          [grantId],
        )
      },

      async setStatus(grantId: string, status: GrantStatus): Promise<void> {
        // Set frozen_at when freezing so the 48h clawback clock starts.
        await runner.query(
          `UPDATE ${S}.fg_grants
              SET status = $1,
                  frozen_at = CASE WHEN $1 = 'frozen' THEN now() ELSE frozen_at END
            WHERE id = $2`,
          [status, grantId],
        )
      },

      async getById(id: string): Promise<Grant | null> {
        const rows = await runner.query(`SELECT * FROM ${S}.fg_grants WHERE id = $1`, [id])
        return rows[0] ? mapGrant(rows[0]) : null
      },

      async listForAccount(appId: string, accountId: string): Promise<Grant[]> {
        const rows = await runner.query(
          `SELECT * FROM ${S}.fg_grants
           WHERE app_id = $1 AND account_id = $2
           ORDER BY created_at`,
          [appId, accountId],
        )
        return rows.map(mapGrant)
      },

      async listForAccountWithClusterStatus(
        appId: string,
        accountId: string,
      ): Promise<{ grants: Grant[]; clusterStatus: ClusterStatus | null }> {
        // Start from fg_accounts so we always get a row (and thus the cluster status)
        // even when the account has no grants yet. Grant columns are NULL on that row.
        const rows = await runner.query(
          `SELECT g.*, c.status AS cluster_status
           FROM ${S}.fg_accounts a
           LEFT JOIN ${S}.fg_grants g
             ON g.account_id = a.id AND g.app_id = $1
           LEFT JOIN ${S}.fg_clusters c ON a.cluster_id = c.id
           WHERE a.id = $2
           ORDER BY g.created_at NULLS LAST`,
          [appId, accountId],
        )
        // The first row always carries the cluster status (even if grant columns are null).
        const clusterStatus =
          rows.length > 0
            ? ((rows[0] as { cluster_status: ClusterStatus | null }).cluster_status ?? null)
            : null
        // Filter out the placeholder row (no grant: id is null).
        const grants = rows.filter((row) => (row as { id: unknown }).id !== null).map(mapGrant)
        return { grants, clusterStatus }
      },

      async listForExternalIdWithClusterStatus(
        appId: string,
        externalId: string,
      ): Promise<{
        accountId: string | null
        grants: Grant[]
        clusterStatus: ClusterStatus | null
      }> {
        // Combines accounts.getByExternalId + listForAccountWithClusterStatus into
        // one round trip for the common guard() externalId path.
        const rows = await runner.query(
          `SELECT a.id AS acct_id, g.*, c.status AS cluster_status
           FROM ${S}.fg_accounts a
           LEFT JOIN ${S}.fg_grants g
             ON g.account_id = a.id AND g.app_id = $1
           LEFT JOIN ${S}.fg_clusters c ON a.cluster_id = c.id
           WHERE a.app_id = $1 AND a.external_id = $2
           ORDER BY g.created_at NULLS LAST`,
          [appId, externalId],
        )
        if (rows.length === 0) return { accountId: null, grants: [], clusterStatus: null }
        const accountId = (rows[0] as { acct_id: string }).acct_id
        const clusterStatus =
          (rows[0] as { cluster_status: ClusterStatus | null }).cluster_status ?? null
        const grants = rows.filter((row) => (row as { id: unknown }).id !== null).map(mapGrant)
        return { accountId, grants, clusterStatus }
      },

      /**
       * Set-based UPDATE: processes all eligible frozen grants in one query.
       * A grant is clawed back when frozen_at < cutoffTime and no pending appeal exists.
       */
      async processClawbacks(cutoffTime: Date, appId: string): Promise<number> {
        const rows = await runner.query(
          `UPDATE ${S}.fg_grants g
           SET status = 'clawed_back', clawback_at = now()
           WHERE g.app_id = $1
             AND g.status = 'frozen'
             AND g.frozen_at < $2
             AND NOT EXISTS (
               SELECT 1 FROM ${S}.fg_appeals a
               WHERE a.grant_id = g.id AND a.status = 'pending'
             )
           RETURNING g.id`,
          [appId, cutoffTime],
        )
        return rows.length
      },

      /**
       * Set-based UPDATE: releases all pending grants whose release_at has passed.
       * Frozen and clawed_back grants are never touched.
       */
      async releaseDue(nowTime: Date, appId: string): Promise<number> {
        const rows = await runner.query(
          `UPDATE ${S}.fg_grants
           SET status = 'released', released_at = now()
           WHERE app_id = $1
             AND status = 'pending'
             AND release_at IS NOT NULL
             AND release_at <= $2
           RETURNING id`,
          [appId, nowTime],
        )
        return rows.length
      },
    },

    // -------------------------------------------------------------------------
    // Appeals
    // -------------------------------------------------------------------------
    appeals: {
      async insert(data: InsertAppealData): Promise<Appeal> {
        const rows = await runner.query(
          `INSERT INTO ${S}.fg_appeals
            (app_id, account_id, grant_id, decision_id, reason)
           VALUES ($1, $2, $3, $4, $5)
           RETURNING *`,
          [data.appId, data.accountId, data.grantId ?? null, data.decisionId ?? null, data.reason],
        )
        return mapAppeal(requireRow(rows, 'insert appeal'))
      },

      async getByGrant(grantId: string): Promise<Appeal[]> {
        const rows = await runner.query(
          `SELECT * FROM ${S}.fg_appeals WHERE grant_id = $1 ORDER BY created_at`,
          [grantId],
        )
        return rows.map(mapAppeal)
      },

      async getByAccount(appId: string, accountId: string): Promise<Appeal[]> {
        const rows = await runner.query(
          `SELECT * FROM ${S}.fg_appeals
           WHERE app_id = $1 AND account_id = $2
           ORDER BY created_at`,
          [appId, accountId],
        )
        return rows.map(mapAppeal)
      },

      async updateStatus(id: string, status: AppealStatus, reviewedBy?: string): Promise<void> {
        await runner.query(
          `UPDATE ${S}.fg_appeals
           SET status = $1,
               reviewed_by = COALESCE($2, reviewed_by),
               reviewed_at = CASE WHEN $1 <> 'pending' THEN now() ELSE reviewed_at END
           WHERE id = $3`,
          [status, reviewedBy ?? null, id],
        )
      },

      async hasPendingAppeal(grantId: string): Promise<boolean> {
        const rows = await runner.query(
          `SELECT 1 FROM ${S}.fg_appeals
           WHERE grant_id = $1 AND status = 'pending'
           LIMIT 1`,
          [grantId],
        )
        return rows.length > 0
      },
    },

    // -------------------------------------------------------------------------
    // Challenge tokens
    // -------------------------------------------------------------------------
    challengeTokens: {
      async insert(data: InsertChallengeTokenData): Promise<ChallengeToken> {
        const rows = await runner.query(
          `INSERT INTO ${S}.fg_challenge_tokens (app_id, token, expires_at)
           VALUES ($1, $2, $3)
           RETURNING *`,
          [data.appId, data.token, data.expiresAt],
        )
        return mapChallenge(requireRow(rows, 'insert challenge token'))
      },

      async get(token: string): Promise<ChallengeToken | null> {
        const rows = await runner.query(`SELECT * FROM ${S}.fg_challenge_tokens WHERE token = $1`, [
          token,
        ])
        return rows[0] ? mapChallenge(rows[0]) : null
      },

      async consume(token: string): Promise<boolean> {
        const rows = await runner.query(
          `UPDATE ${S}.fg_challenge_tokens
           SET consumed_at = now()
           WHERE token = $1 AND consumed_at IS NULL
           RETURNING id`,
          [token],
        )
        return rows.length > 0
      },

      async cleanExpired(): Promise<number> {
        const rows = await runner.query(
          `DELETE FROM ${S}.fg_challenge_tokens
           WHERE expires_at < now()
           RETURNING id`,
          [],
        )
        return rows.length
      },
    },

    // -------------------------------------------------------------------------
    // Async jobs (FOR UPDATE SKIP LOCKED)
    // -------------------------------------------------------------------------
    asyncJobs: {
      async enqueue(data: EnqueueJobData): Promise<AsyncJob> {
        const rows = await runner.query(
          `INSERT INTO ${S}.fg_async_jobs
            (app_id, job_type, payload, max_attempts, run_after)
           VALUES ($1, $2, $3, $4, $5)
           RETURNING *`,
          [
            data.appId,
            data.jobType,
            JSON.stringify(data.payload),
            data.maxAttempts ?? 3,
            data.runAfter ?? null,
          ],
        )
        return mapAsyncJob(requireRow(rows, 'enqueue job'))
      },

      async dequeue(options: DequeueOptions): Promise<AsyncJob[]> {
        const { appId, jobTypes, batchSize = 10, lockDurationMs = 30_000 } = options
        const lockUntil = new Date(Date.now() + lockDurationMs)

        // Build the job_type filter
        let jobTypeClause = ''
        const extraParams: unknown[] = []

        if (jobTypes && jobTypes.length > 0) {
          // $4 = array of job types (after appIdParam=$1, batchSize=$2, lockUntil=$3)
          jobTypeClause = 'AND job_type = ANY($4::text[])'
          extraParams.push(jobTypes)
        }

        const appIdParam = appId ?? null

        // Atomic dequeue: SELECT ... FOR UPDATE SKIP LOCKED then UPDATE
        // Only dequeue jobs whose run_after is null or already due (durable backoff).
        const rows = await runner.query(
          `UPDATE ${S}.fg_async_jobs
           SET status = 'processing',
               attempts = attempts + 1,
               locked_until = $3
           WHERE id IN (
             SELECT id FROM ${S}.fg_async_jobs
             WHERE status = 'pending'
               AND ($1::text IS NULL OR app_id = $1)
               AND (locked_until IS NULL OR locked_until < now())
               AND (run_after IS NULL OR run_after <= now())
               ${jobTypeClause}
             ORDER BY created_at
             LIMIT $2
             FOR UPDATE SKIP LOCKED
           )
           RETURNING *`,
          [appIdParam, batchSize, lockUntil, ...extraParams],
        )
        return rows.map(mapAsyncJob)
      },

      async updateStatus(id: string, status: AsyncJobStatus, error?: string): Promise<void> {
        await runner.query(
          `UPDATE ${S}.fg_async_jobs
           SET status = $1,
               error = COALESCE($2, error),
               completed_at = CASE WHEN $1 = 'completed' THEN now() ELSE completed_at END,
               locked_until = NULL
           WHERE id = $3`,
          [status, error ?? null, id],
        )
      },

      async reschedule(id: string, runAfter: Date, error?: string): Promise<void> {
        await runner.query(
          `UPDATE ${S}.fg_async_jobs
           SET status = 'pending',
               run_after = $1,
               locked_until = NULL,
               error = COALESCE($2, error)
           WHERE id = $3`,
          [runAfter, error ?? null, id],
        )
      },
    },

    // -------------------------------------------------------------------------
    // MCP audit log
    // -------------------------------------------------------------------------
    audit: {
      async insert(data: InsertAuditData): Promise<McpAuditEntry> {
        const rows = await runner.query(
          `INSERT INTO ${S}.fg_mcp_audit
            (tool_name, scope, caller, input_hash, result_summary)
           VALUES ($1, $2, $3, $4, $5)
           RETURNING *`,
          [data.toolName, data.scope, data.caller, data.inputHash, data.resultSummary],
        )
        return mapAudit(requireRow(rows, 'insert audit'))
      },
    },

    // -------------------------------------------------------------------------
    // Maintenance / sweep
    // -------------------------------------------------------------------------
    maintenance: {
      async purgeDecisionsBefore(date: Date, appId: string): Promise<number> {
        // For large-scale retention, prefer dropping partitions via the CLI.
        // This DELETE works across all partitions; Postgres prunes relevant ones.
        const rows = await runner.query(
          `DELETE FROM ${S}.fg_decisions
           WHERE created_at < $1 AND app_id = $2
           RETURNING id`,
          [date, appId],
        )
        return rows.length
      },

      async getRetentionConfig(appId: string): Promise<RetentionConfig | null> {
        const rows = await runner.query(
          `SELECT * FROM ${S}.fg_retention_config WHERE app_id = $1`,
          [appId],
        )
        return rows[0] ? mapRetentionConfig(rows[0]) : null
      },

      async acquireSweepLease(owner: string, durationMs: number): Promise<boolean> {
        const expiresAt = new Date(Date.now() + durationMs)
        // Upsert the singleton row only if it's expired or doesn't exist.
        const rows = await runner.query(
          `INSERT INTO ${S}.fg_sweep_lease (id, owner, started_at, expires_at)
           VALUES ('singleton', $1, now(), $2)
           ON CONFLICT (id) DO UPDATE
             SET owner = $1, started_at = now(), expires_at = $2
             WHERE ${S}.fg_sweep_lease.expires_at < now()
           RETURNING id`,
          [owner, expiresAt],
        )
        return rows.length > 0
      },

      async releaseSweepLease(owner: string): Promise<void> {
        await runner.query(
          `DELETE FROM ${S}.fg_sweep_lease
           WHERE id = 'singleton' AND owner = $1`,
          [owner],
        )
      },

      async getSweepLease(): Promise<SweepLease | null> {
        const rows = await runner.query(
          `SELECT * FROM ${S}.fg_sweep_lease WHERE id = 'singleton'`,
          [],
        )
        return rows[0] ? mapSweepLease(rows[0]) : null
      },

      async updateSweepCursor(cursor: Record<string, unknown>): Promise<void> {
        await runner.query(
          `UPDATE ${S}.fg_sweep_lease
           SET cursor_state = $1
           WHERE id = 'singleton'`,
          [JSON.stringify(cursor)],
        )
      },
    },
  }
}

/**
 * Wraps a QueryRunner factory (which provides a transaction-scoped runner)
 * into a full DatabasePort. The statementTimeoutMs is applied at the start
 * of each transaction via SET LOCAL (safe for PgBouncer transaction mode).
 */
export abstract class BaseDatabasePort implements DatabasePort {
  abstract transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T>
}
