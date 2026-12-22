import { randomUUID } from 'node:crypto'
import { MERGE_RECHECK_MINUTES, SIGNAL_LAST_SEEN_THROTTLE_HOURS } from '../constants/thresholds.js'
import type { DatabasePort, Tx } from '../ports/database.js'
import type { Account, AccountStatus, UpsertAccountData } from '../types/account.js'
import type { Appeal, AppealStatus, InsertAppealData } from '../types/appeal.js'
import type {
  AsyncJob,
  AsyncJobStatus,
  DequeueOptions,
  EnqueueJobData,
} from '../types/async-job.js'
import type { ChallengeToken, InsertChallengeTokenData } from '../types/challenge.js'
import type { Cluster, ClusterStatus, MergeLogEntry } from '../types/cluster.js'
import type { Decision, DecisionTier, InsertDecisionData } from '../types/decision.js'
import type {
  AtomicDecrementParams,
  AtomicDecrementResult,
  Grant,
  GrantStatus,
  InsertGrantData,
} from '../types/grant.js'
import type { RetentionConfig, SweepLease } from '../types/guard-result.js'
import type { InsertAuditData, McpAuditEntry } from '../types/mcp-audit.js'
import type { Signal, SignalType, UpsertSignalData } from '../types/signal.js'

function now(): Date {
  return new Date()
}
function uuid(): string {
  return randomUUID()
}
function hoursAgo(h: number): Date {
  return new Date(Date.now() - h * 3600 * 1000)
}
function isoDate(): string {
  return new Date().toISOString().slice(0, 10)
}

/** Shared mutable store - all tables as plain Maps. */
export class InMemoryStore {
  accounts = new Map<string, Account>()
  signals = new Map<string, Signal>()
  clusters = new Map<string, Cluster>()
  mergeLog = new Map<string, MergeLogEntry>()
  decisions = new Map<string, Decision>()
  grants = new Map<string, Grant>()
  appeals = new Map<string, Appeal>()
  challengeTokens = new Map<string, ChallengeToken>()
  asyncJobs = new Map<string, AsyncJob>()
  auditLog = new Map<string, McpAuditEntry>()
  sweepLease: SweepLease | null = null
  retentionConfigs = new Map<string, RetentionConfig>()

  reset(): void {
    this.accounts.clear()
    this.signals.clear()
    this.clusters.clear()
    this.mergeLog.clear()
    this.decisions.clear()
    this.grants.clear()
    this.appeals.clear()
    this.challengeTokens.clear()
    this.asyncJobs.clear()
    this.auditLog.clear()
    this.sweepLease = null
    this.retentionConfigs.clear()
  }
}

function buildTx(store: InMemoryStore): Tx {
  return {
    accounts: {
      async upsert(data: UpsertAccountData): Promise<Account> {
        const existing = Array.from(store.accounts.values()).find(
          (a) => a.appId === data.appId && a.externalId === data.externalId,
        )
        if (existing) {
          const updated: Account = {
            ...existing,
            emailNormHash: data.emailNormHash,
            phoneHash: data.phoneHash ?? existing.phoneHash,
            provider: data.provider ?? existing.provider,
            providerSub: data.providerSub ?? existing.providerSub,
            hmacKeyVersion: data.hmacKeyVersion,
            updatedAt: now(),
          }
          store.accounts.set(existing.id, updated)
          return updated
        }
        const account: Account = {
          id: uuid(),
          appId: data.appId,
          externalId: data.externalId,
          provider: data.provider ?? null,
          providerSub: data.providerSub ?? null,
          emailNormHash: data.emailNormHash,
          phoneHash: data.phoneHash ?? null,
          clusterId: null,
          status: 'active',
          riskScore: 0,
          riskTier: 'allow',
          hmacKeyVersion: data.hmacKeyVersion,
          createdAt: now(),
          updatedAt: now(),
        }
        store.accounts.set(account.id, account)
        return account
      },
      async getById(id: string): Promise<Account | null> {
        return store.accounts.get(id) ?? null
      },
      async getByExternalId(appId: string, externalId: string): Promise<Account | null> {
        return (
          Array.from(store.accounts.values()).find(
            (a) => a.appId === appId && a.externalId === externalId,
          ) ?? null
        )
      },
      async updateCluster(accountId: string, clusterId: string | null): Promise<void> {
        const a = store.accounts.get(accountId)
        if (a) store.accounts.set(accountId, { ...a, clusterId, updatedAt: now() })
      },
      async updateRiskScore(accountId: string, score: number, tier: DecisionTier): Promise<void> {
        const a = store.accounts.get(accountId)
        if (a)
          store.accounts.set(accountId, {
            ...a,
            riskScore: score,
            riskTier: tier,
            updatedAt: now(),
          })
      },
      async setStatus(accountId: string, status: AccountStatus): Promise<void> {
        const a = store.accounts.get(accountId)
        if (a) store.accounts.set(accountId, { ...a, status, updatedAt: now() })
      },
      async listByEmailHash(appId: string, emailNormHash: string): Promise<Account[]> {
        return Array.from(store.accounts.values()).filter(
          (a) => a.appId === appId && a.emailNormHash === emailNormHash,
        )
      },
    },

    signals: {
      async upsert(data: UpsertSignalData): Promise<Signal> {
        const key = `${data.appId}:${data.signalType}:${data.valueHash}:${data.accountId}`
        const existing = store.signals.get(key)
        if (existing) {
          const staleHours = (Date.now() - existing.lastSeen.getTime()) / 3600000
          const updated: Signal = {
            ...existing,
            seenCount: existing.seenCount + 1,
            lastSeen: staleHours > SIGNAL_LAST_SEEN_THROTTLE_HOURS ? now() : existing.lastSeen,
          }
          store.signals.set(key, updated)
          return updated
        }
        const signal: Signal = {
          id: uuid(),
          appId: data.appId,
          accountId: data.accountId,
          signalType: data.signalType,
          valueHash: data.valueHash,
          valueMeta: data.valueMeta ?? null,
          confidence: data.confidence,
          linkTier: data.linkTier,
          source: data.source,
          linkable: data.linkable,
          hmacKeyVersion: data.hmacKeyVersion,
          firstSeen: now(),
          lastSeen: now(),
          seenCount: 1,
        }
        store.signals.set(key, signal)
        return signal
      },
      async findCoSharing(
        appId: string,
        signalType: SignalType,
        valueHash: string,
        limit: number,
      ): Promise<Array<{ accountId: string }>> {
        const matches = Array.from(store.signals.values()).filter(
          (s) => s.appId === appId && s.signalType === signalType && s.valueHash === valueHash,
        )
        // Return at most limit rows (CR7: LIMIT cap+1 to detect overflow)
        return matches.slice(0, limit).map((s) => ({ accountId: s.accountId }))
      },
      async countBurst(
        appId: string,
        signalType: SignalType,
        valueHash: string,
        windowSeconds: number,
      ): Promise<number> {
        const cutoff = new Date(Date.now() - windowSeconds * 1000)
        return Array.from(store.signals.values()).filter(
          (s) =>
            s.appId === appId &&
            s.signalType === signalType &&
            s.valueHash === valueHash &&
            s.firstSeen > cutoff,
        ).length
      },
      async upsertMany(data: UpsertSignalData[]): Promise<Signal[]> {
        const results: Signal[] = []
        for (const d of data) {
          const key = `${d.appId}:${d.signalType}:${d.valueHash}:${d.accountId}`
          const existing = store.signals.get(key)
          if (existing) {
            const staleHours = (Date.now() - existing.lastSeen.getTime()) / 3600000
            const updated: Signal = {
              ...existing,
              seenCount: existing.seenCount + 1,
              lastSeen: staleHours > SIGNAL_LAST_SEEN_THROTTLE_HOURS ? now() : existing.lastSeen,
            }
            store.signals.set(key, updated)
            results.push(updated)
          } else {
            const signal: Signal = {
              id: uuid(),
              appId: d.appId,
              accountId: d.accountId,
              signalType: d.signalType,
              valueHash: d.valueHash,
              valueMeta: d.valueMeta ?? null,
              confidence: d.confidence,
              linkTier: d.linkTier,
              source: d.source,
              linkable: d.linkable,
              hmacKeyVersion: d.hmacKeyVersion,
              firstSeen: now(),
              lastSeen: now(),
              seenCount: 1,
            }
            store.signals.set(key, signal)
            results.push(signal)
          }
        }
        return results
      },
      async findCoSharingMany(
        appId: string,
        queries: Array<{ signalType: SignalType; valueHash: string; limit: number }>,
      ): Promise<Map<string, Array<{ accountId: string }>>> {
        const result = new Map<string, Array<{ accountId: string }>>()
        for (const q of queries) {
          const mapKey = `${q.signalType}:${q.valueHash}`
          const matches = Array.from(store.signals.values()).filter(
            (s) =>
              s.appId === appId && s.signalType === q.signalType && s.valueHash === q.valueHash,
          )
          result.set(
            mapKey,
            matches.slice(0, q.limit).map((s) => ({ accountId: s.accountId })),
          )
        }
        return result
      },
      async countBurstMany(
        appId: string,
        signals: Array<{ signalType: SignalType; valueHash: string }>,
        windowSeconds: number,
      ): Promise<Map<string, number>> {
        const cutoff = new Date(Date.now() - windowSeconds * 1000)
        const result = new Map<string, number>()
        for (const sig of signals) {
          const count = Array.from(store.signals.values()).filter(
            (s) =>
              s.appId === appId &&
              s.signalType === sig.signalType &&
              s.valueHash === sig.valueHash &&
              s.firstSeen > cutoff,
          ).length
          if (count > 0) result.set(`${sig.signalType}:${sig.valueHash}`, count)
        }
        return result
      },
      async getByAccount(accountId: string): Promise<Signal[]> {
        return Array.from(store.signals.values()).filter((s) => s.accountId === accountId)
      },
    },

    locks: {
      // In-memory: no actual locking needed (single-threaded JS)
      async hardSignal(_appId: string, _signalKey: string): Promise<void> {},
      async hardSignalMany(_appId: string, _signalKeys: string[]): Promise<void> {},
    },

    clusters: {
      async create(appId: string): Promise<Cluster> {
        const cluster: Cluster = {
          id: uuid(),
          appId,
          memberCount: 1,
          maxScore: null,
          status: 'active',
          reviewedBy: null,
          reviewedAt: null,
          frozenAt: null,
          createdAt: now(),
          updatedAt: now(),
        }
        store.clusters.set(cluster.id, cluster)
        return cluster
      },
      async getById(id: string): Promise<Cluster | null> {
        return store.clusters.get(id) ?? null
      },
      async merge(
        fromId: string,
        intoId: string,
        appId: string,
        triggerSignal: SignalType,
      ): Promise<void> {
        const fromCluster = store.clusters.get(fromId)
        const intoCluster = store.clusters.get(intoId)
        if (!fromCluster || !intoCluster) return

        // Move all accounts from fromId to intoId
        const fromMembers = Array.from(store.accounts.values()).filter(
          (a) => a.clusterId === fromId,
        )
        for (const a of fromMembers) {
          store.accounts.set(a.id, { ...a, clusterId: intoId, updatedAt: now() })
        }

        // Update intoCluster member count
        const newMemberCount = intoCluster.memberCount + fromCluster.memberCount
        store.clusters.set(intoId, {
          ...intoCluster,
          memberCount: newMemberCount,
          updatedAt: now(),
        })

        // Insert merge log entry
        const mergeEntry: MergeLogEntry = {
          id: uuid(),
          appId,
          clusterA: fromId,
          clusterB: intoId,
          mergedInto: intoId,
          triggerSignal,
          mergedAt: now(),
          recheckedAt: null,
        }
        store.mergeLog.set(mergeEntry.id, mergeEntry)

        // Remove the from cluster
        store.clusters.delete(fromId)
      },
      async updateStatus(id: string, status: ClusterStatus): Promise<void> {
        const c = store.clusters.get(id)
        if (c) {
          store.clusters.set(id, {
            ...c,
            status,
            frozenAt: status === 'frozen' ? now() : c.frozenAt,
            updatedAt: now(),
          })
        }
      },
      async getForAccount(accountId: string): Promise<Cluster | null> {
        const a = store.accounts.get(accountId)
        if (!a?.clusterId) return null
        return store.clusters.get(a.clusterId) ?? null
      },
      async list(
        appId: string,
        options?: { status?: ClusterStatus; limit?: number; offset?: number },
      ): Promise<Cluster[]> {
        let results = Array.from(store.clusters.values()).filter((c) => c.appId === appId)
        if (options?.status) results = results.filter((c) => c.status === options.status)
        const offset = options?.offset ?? 0
        const limit = options?.limit ?? results.length
        return results.slice(offset, offset + limit)
      },
      async listMembers(clusterId: string): Promise<Account[]> {
        return Array.from(store.accounts.values()).filter((a) => a.clusterId === clusterId)
      },
      async split(clusterId: string, accountIds: string[], appId: string): Promise<Cluster> {
        const original = store.clusters.get(clusterId)
        if (!original) throw new Error(`Cluster ${clusterId} not found`)

        const newCluster: Cluster = {
          id: uuid(),
          appId,
          memberCount: accountIds.length,
          maxScore: null,
          status: 'active',
          reviewedBy: null,
          reviewedAt: null,
          frozenAt: null,
          createdAt: now(),
          updatedAt: now(),
        }
        store.clusters.set(newCluster.id, newCluster)

        for (const aid of accountIds) {
          const a = store.accounts.get(aid)
          if (a) store.accounts.set(aid, { ...a, clusterId: newCluster.id, updatedAt: now() })
        }

        const remaining = original.memberCount - accountIds.length
        store.clusters.set(clusterId, {
          ...original,
          memberCount: Math.max(remaining, 0),
          updatedAt: now(),
        })

        return newCluster
      },
    },

    mergeLog: {
      async insert(
        entry: Omit<MergeLogEntry, 'id' | 'mergedAt' | 'recheckedAt'>,
      ): Promise<MergeLogEntry> {
        const row: MergeLogEntry = {
          ...entry,
          id: uuid(),
          mergedAt: now(),
          recheckedAt: null,
        }
        store.mergeLog.set(row.id, row)
        return row
      },
      async getPendingRecheck(
        appId: string,
        minutes = MERGE_RECHECK_MINUTES,
      ): Promise<MergeLogEntry[]> {
        const cutoff = new Date(Date.now() - minutes * 60 * 1000)
        return Array.from(store.mergeLog.values()).filter(
          (e) => e.appId === appId && e.recheckedAt === null && e.mergedAt > cutoff,
        )
      },
      async markRechecked(id: string): Promise<void> {
        const e = store.mergeLog.get(id)
        if (e) store.mergeLog.set(id, { ...e, recheckedAt: now() })
      },
      async listByCluster(clusterId: string): Promise<MergeLogEntry[]> {
        return Array.from(store.mergeLog.values())
          .filter((e) => e.clusterA === clusterId || e.clusterB === clusterId)
          .sort((a, b) => a.mergedAt.getTime() - b.mergedAt.getTime())
      },
    },

    decisions: {
      async insert(data: InsertDecisionData): Promise<Decision> {
        const decision: Decision = {
          id: uuid(),
          appId: data.appId,
          accountId: data.accountId,
          trigger: data.trigger,
          phase: data.phase,
          decision: data.decision,
          scoringModelVersion: data.scoringModelVersion,
          reasons: data.reasons,
          rawScore: data.rawScore,
          finalScore: data.finalScore,
          creditPolicy: data.creditPolicy ?? null,
          mode: data.mode,
          failureMode: data.failureMode ?? null,
          idempotencyKey: data.idempotencyKey ?? null,
          durationMs: data.durationMs,
          createdAt: now(),
        }
        store.decisions.set(decision.id, decision)
        return decision
      },
      async findByIdempotencyKey(appId: string, key: string): Promise<Decision | null> {
        return (
          Array.from(store.decisions.values()).find(
            (d) => d.appId === appId && d.idempotencyKey === key,
          ) ?? null
        )
      },
      async getById(id: string): Promise<Decision | null> {
        return store.decisions.get(id) ?? null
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
        let results = Array.from(store.decisions.values()).filter(
          (d) =>
            d.appId === params.appId &&
            d.createdAt >= params.since &&
            d.createdAt <= until &&
            (params.mode == null || d.mode === params.mode),
        )
        // Sort by createdAt asc, then by id for stable cursor
        results.sort(
          (a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id),
        )
        // Cursor-based pagination: cursor is the last seen id
        if (params.cursor) {
          const idx = results.findIndex((d) => d.id === params.cursor)
          if (idx !== -1) results = results.slice(idx + 1)
        }
        const limit = params.limit ?? 50
        const page = results.slice(0, limit)
        const nextCursor = results.length > limit ? (page[page.length - 1]?.id ?? null) : null
        return { decisions: page, nextCursor }
      },
    },

    grants: {
      async insert(data: InsertGrantData): Promise<{ grant: Grant; isNew: boolean }> {
        // ON CONFLICT DO NOTHING: check unique key (appId, accountId, benefitType, grantPeriod, decisionId)
        const existing = Array.from(store.grants.values()).find(
          (g) =>
            g.appId === data.appId &&
            g.accountId === data.accountId &&
            g.benefitType === data.benefitType &&
            g.grantPeriod === (data.grantPeriod ?? null) &&
            g.decisionId === (data.decisionId ?? null),
        )
        if (existing) return { grant: existing, isNew: false }

        const grant: Grant = {
          id: uuid(),
          appId: data.appId,
          accountId: data.accountId,
          benefitType: data.benefitType,
          grantPeriod: data.grantPeriod ?? null,
          amount: data.amount,
          currency: data.currency ?? 'credits',
          status: 'pending',
          releasedAt: null,
          releaseAt: data.releaseAt ?? null,
          frozenAt: null,
          clawbackAt: null,
          expiresAt: data.expiresAt ?? null,
          dailyCap: data.dailyCap ?? null,
          dailySpent: 0,
          dailySpentDate: null,
          modelTier: data.modelTier ?? null,
          remaining: data.amount,
          decisionId: data.decisionId ?? null,
          createdAt: now(),
        }
        store.grants.set(grant.id, grant)
        return { grant, isNew: true }
      },
      async getActive(appId: string, accountId: string, benefitType: string): Promise<Grant[]> {
        return Array.from(store.grants.values()).filter(
          (g) =>
            g.appId === appId &&
            g.accountId === accountId &&
            g.benefitType === benefitType &&
            g.status === 'released',
        )
      },
      async atomicDecrement(params: AtomicDecrementParams): Promise<AtomicDecrementResult | null> {
        // Find the best active grant with enough remaining
        const eligibleGrant = Array.from(store.grants.values()).find(
          (g) =>
            g.appId === params.appId &&
            g.accountId === params.accountId &&
            g.benefitType === params.benefitType &&
            g.status === 'released' &&
            g.remaining >= params.cost &&
            (g.expiresAt === null || g.expiresAt > new Date()),
        )
        if (!eligibleGrant) return null

        // Check daily cap
        if (eligibleGrant.dailyCap !== null) {
          const todayStr = isoDate()
          const spentToday =
            eligibleGrant.dailySpentDate === todayStr ? eligibleGrant.dailySpent : 0
          if (spentToday + params.cost > eligibleGrant.dailyCap) return null
        }

        const todayStr = isoDate()
        const prevSpent = eligibleGrant.dailySpentDate === todayStr ? eligibleGrant.dailySpent : 0
        const newDailySpent = prevSpent + params.cost

        const updated: Grant = {
          ...eligibleGrant,
          remaining: eligibleGrant.remaining - params.cost,
          dailySpent: newDailySpent,
          dailySpentDate: todayStr,
        }
        store.grants.set(eligibleGrant.id, updated)
        return {
          remaining: updated.remaining,
          dailySpent: updated.dailySpent,
          dailyCap: updated.dailyCap,
        }
      },
      async freezeForCluster(clusterId: string, appId: string): Promise<number> {
        const clusterAccountIds = new Set(
          Array.from(store.accounts.values())
            .filter((a) => a.clusterId === clusterId && a.appId === appId)
            .map((a) => a.id),
        )
        let count = 0
        for (const [id, g] of store.grants) {
          if (
            g.appId === appId &&
            clusterAccountIds.has(g.accountId) &&
            g.status === 'released' &&
            g.remaining > 0
          ) {
            store.grants.set(id, { ...g, status: 'frozen', frozenAt: now() })
            count++
          }
          // Also freeze pending grants
          if (g.appId === appId && clusterAccountIds.has(g.accountId) && g.status === 'pending') {
            store.grants.set(id, { ...g, status: 'frozen', frozenAt: now() })
            count++
          }
        }
        return count
      },
      async unfreezeForCluster(clusterId: string): Promise<number> {
        // Find accounts in this cluster
        const memberIds = new Set(
          Array.from(store.accounts.values())
            .filter((a) => a.clusterId === clusterId)
            .map((a) => a.id),
        )
        let count = 0
        for (const [id, g] of store.grants) {
          if (memberIds.has(g.accountId) && g.status === 'frozen') {
            store.grants.set(id, { ...g, status: 'released', frozenAt: null, releasedAt: now() })
            count++
          }
        }
        return count
      },
      async unfreeze(grantId: string): Promise<void> {
        const g = store.grants.get(grantId)
        if (g && g.status === 'frozen') {
          store.grants.set(grantId, { ...g, status: 'released', frozenAt: null, releasedAt: now() })
        }
      },
      async setStatus(grantId: string, status: GrantStatus): Promise<void> {
        const g = store.grants.get(grantId)
        if (g)
          store.grants.set(grantId, {
            ...g,
            status,
            ...(status === 'frozen' ? { frozenAt: now() } : {}),
          })
      },
      async getById(id: string): Promise<Grant | null> {
        return store.grants.get(id) ?? null
      },
      async listForAccount(appId: string, accountId: string): Promise<Grant[]> {
        return Array.from(store.grants.values()).filter(
          (g) => g.appId === appId && g.accountId === accountId,
        )
      },
      async listForAccountWithClusterStatus(
        appId: string,
        accountId: string,
      ): Promise<{ grants: Grant[]; clusterStatus: ClusterStatus | null }> {
        const grants = Array.from(store.grants.values()).filter(
          (g) => g.appId === appId && g.accountId === accountId,
        )
        const account = store.accounts.get(accountId)
        const cluster = account?.clusterId ? store.clusters.get(account.clusterId) : undefined
        return { grants, clusterStatus: cluster?.status ?? null }
      },
      async listForExternalIdWithClusterStatus(
        appId: string,
        externalId: string,
      ): Promise<{
        accountId: string | null
        grants: Grant[]
        clusterStatus: ClusterStatus | null
      }> {
        const account = Array.from(store.accounts.values()).find(
          (a) => a.appId === appId && a.externalId === externalId,
        )
        if (!account) return { accountId: null, grants: [], clusterStatus: null }
        const grants = Array.from(store.grants.values()).filter(
          (g) => g.appId === appId && g.accountId === account.id,
        )
        const cluster = account.clusterId ? store.clusters.get(account.clusterId) : undefined
        return { accountId: account.id, grants, clusterStatus: cluster?.status ?? null }
      },
      async processClawbacks(cutoffTime: Date, appId: string): Promise<number> {
        let count = 0
        for (const [id, g] of store.grants) {
          if (
            g.appId === appId &&
            g.status === 'frozen' &&
            g.frozenAt !== null &&
            g.frozenAt < cutoffTime
          ) {
            // Check no pending appeal
            const hasPendingAppeal = Array.from(store.appeals.values()).some(
              (a) => a.grantId === id && a.status === 'pending',
            )
            if (!hasPendingAppeal) {
              store.grants.set(id, { ...g, status: 'clawed_back', clawbackAt: now() })
              count++
            }
          }
        }
        return count
      },

      async releaseDue(nowTime: Date, appId: string): Promise<number> {
        let count = 0
        for (const [id, g] of store.grants) {
          if (
            g.appId === appId &&
            g.status === 'pending' &&
            g.releaseAt !== null &&
            g.releaseAt <= nowTime
          ) {
            store.grants.set(id, { ...g, status: 'released', releasedAt: now() })
            count++
          }
        }
        return count
      },
    },

    appeals: {
      async insert(data: InsertAppealData): Promise<Appeal> {
        const appeal: Appeal = {
          id: uuid(),
          appId: data.appId,
          accountId: data.accountId,
          grantId: data.grantId ?? null,
          decisionId: data.decisionId ?? null,
          status: 'pending',
          reason: data.reason,
          reviewedBy: null,
          reviewedAt: null,
          createdAt: now(),
        }
        store.appeals.set(appeal.id, appeal)
        return appeal
      },
      async getByGrant(grantId: string): Promise<Appeal[]> {
        return Array.from(store.appeals.values()).filter((a) => a.grantId === grantId)
      },
      async getByAccount(appId: string, accountId: string): Promise<Appeal[]> {
        return Array.from(store.appeals.values()).filter(
          (a) => a.appId === appId && a.accountId === accountId,
        )
      },
      async updateStatus(id: string, status: AppealStatus, reviewedBy?: string): Promise<void> {
        const a = store.appeals.get(id)
        if (a) {
          store.appeals.set(id, {
            ...a,
            status,
            reviewedBy: reviewedBy ?? a.reviewedBy,
            reviewedAt: status !== 'pending' ? now() : a.reviewedAt,
          })
        }
      },
      async hasPendingAppeal(grantId: string): Promise<boolean> {
        return Array.from(store.appeals.values()).some(
          (a) => a.grantId === grantId && a.status === 'pending',
        )
      },
    },

    challengeTokens: {
      async insert(data: InsertChallengeTokenData): Promise<ChallengeToken> {
        const token: ChallengeToken = {
          id: uuid(),
          appId: data.appId,
          token: data.token,
          expiresAt: data.expiresAt,
          consumedAt: null,
          createdAt: now(),
        }
        store.challengeTokens.set(data.token, token)
        return token
      },
      async get(token: string): Promise<ChallengeToken | null> {
        return store.challengeTokens.get(token) ?? null
      },
      async consume(token: string): Promise<boolean> {
        const t = store.challengeTokens.get(token)
        if (!t || t.consumedAt !== null) return false
        store.challengeTokens.set(token, { ...t, consumedAt: now() })
        return true
      },
      async cleanExpired(): Promise<number> {
        let count = 0
        const now_ = now()
        for (const [k, t] of store.challengeTokens) {
          if (t.expiresAt < now_) {
            store.challengeTokens.delete(k)
            count++
          }
        }
        return count
      },
    },

    asyncJobs: {
      async enqueue(data: EnqueueJobData): Promise<AsyncJob> {
        const job: AsyncJob = {
          id: uuid(),
          appId: data.appId,
          jobType: data.jobType,
          payload: data.payload,
          status: 'pending',
          attempts: 0,
          maxAttempts: data.maxAttempts ?? 3,
          lockedUntil: null,
          runAfter: data.runAfter ?? null,
          cursorState: null,
          error: null,
          createdAt: now(),
          completedAt: null,
        }
        store.asyncJobs.set(job.id, job)
        return job
      },
      async dequeue(options: DequeueOptions): Promise<AsyncJob[]> {
        const { appId, jobTypes, batchSize = 10, lockDurationMs = 30000 } = options
        const now_ = now()
        const lockUntil = new Date(Date.now() + lockDurationMs)
        const results: AsyncJob[] = []

        for (const [id, job] of store.asyncJobs) {
          if (results.length >= batchSize) break
          if (job.status !== 'pending') continue
          if (appId && job.appId !== appId) continue
          if (jobTypes && !jobTypes.includes(job.jobType)) continue
          if (job.lockedUntil && job.lockedUntil > now_) continue
          // Only return jobs whose run_after is null or already due
          if (job.runAfter !== null && job.runAfter > now_) continue

          const updated: AsyncJob = {
            ...job,
            status: 'processing',
            attempts: job.attempts + 1,
            lockedUntil: lockUntil,
          }
          store.asyncJobs.set(id, updated)
          results.push(updated)
        }
        return results
      },
      async updateStatus(id: string, status: AsyncJobStatus, error?: string): Promise<void> {
        const j = store.asyncJobs.get(id)
        if (j) {
          store.asyncJobs.set(id, {
            ...j,
            status,
            error: error ?? j.error,
            completedAt: status === 'completed' ? now() : j.completedAt,
            lockedUntil: null,
          })
        }
      },
      async reschedule(id: string, runAfter: Date, error?: string): Promise<void> {
        const j = store.asyncJobs.get(id)
        if (j) {
          store.asyncJobs.set(id, {
            ...j,
            status: 'pending',
            runAfter,
            lockedUntil: null,
            error: error ?? j.error,
          })
        }
      },
    },

    audit: {
      async insert(data: InsertAuditData): Promise<McpAuditEntry> {
        const entry: McpAuditEntry = {
          id: uuid(),
          ...data,
          createdAt: now(),
        }
        store.auditLog.set(entry.id, entry)
        return entry
      },
    },

    maintenance: {
      async purgeDecisionsBefore(date: Date, _appId: string): Promise<number> {
        let count = 0
        for (const [id, d] of store.decisions) {
          if (d.createdAt < date) {
            store.decisions.delete(id)
            count++
          }
        }
        return count
      },
      async getRetentionConfig(appId: string): Promise<RetentionConfig | null> {
        return store.retentionConfigs.get(appId) ?? null
      },
      async acquireSweepLease(owner: string, durationMs: number): Promise<boolean> {
        const now_ = now()
        if (store.sweepLease && store.sweepLease.expiresAt > now_) return false
        store.sweepLease = {
          id: 'singleton',
          owner,
          startedAt: now_,
          expiresAt: new Date(Date.now() + durationMs),
          cursorState: null,
        }
        return true
      },
      async releaseSweepLease(owner: string): Promise<void> {
        if (store.sweepLease?.owner === owner) store.sweepLease = null
      },
      async getSweepLease(): Promise<SweepLease | null> {
        return store.sweepLease
      },
      async updateSweepCursor(cursor: Record<string, unknown>): Promise<void> {
        if (store.sweepLease) {
          store.sweepLease = { ...store.sweepLease, cursorState: cursor }
        }
      },
    },
  }
}

/**
 * In-memory implementation of DatabasePort.
 * A faithful executable spec of the full contract.
 * Used by unit tests in core and credit-policy (WP1, WP3).
 */
export class InMemoryDatabase implements DatabasePort {
  readonly store: InMemoryStore

  constructor(store?: InMemoryStore) {
    this.store = store ?? new InMemoryStore()
  }

  async transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    // Single-threaded JS: transactions are naturally serialized.
    // No actual rollback implemented - if fn throws, the store may be partially mutated.
    // For test use only; production code uses the Postgres implementation.
    const tx = buildTx(this.store)
    return fn(tx)
  }

  /** No-op: in-memory database has no connection pool to drain. */
  async end(): Promise<void> {}
}

/** Create a fresh InMemoryDatabase with an empty store. */
export function createInMemoryDatabase(): InMemoryDatabase {
  return new InMemoryDatabase()
}
