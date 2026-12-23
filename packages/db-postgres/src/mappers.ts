/**
 * Row mappers: convert snake_case DB rows to camelCase TypeScript types.
 *
 * Notes on type coercion:
 * - FLOAT8/NUMERIC columns: the postgres npm package may return strings;
 *   we call Number() to normalise.
 * - TIMESTAMPTZ columns: both drivers return Date objects.
 * - DATE columns: drivers return Date objects; we convert to 'YYYY-MM-DD' strings.
 * - JSONB columns: both drivers return parsed objects.
 * - BOOLEAN columns: both drivers return booleans.
 */

import type {
  Account,
  Appeal,
  AsyncJob,
  ChallengeToken,
  Cluster,
  Decision,
  Grant,
  McpAuditEntry,
  MergeLogEntry,
  RetentionConfig,
  Signal,
  SweepLease,
} from '@tierguard/shared'
import type { DbRow } from './runner.js'

function num(v: unknown): number {
  return Number(v)
}

function maybeNum(v: unknown): number | null {
  return v == null ? null : Number(v)
}

function dateStr(v: unknown): string | null {
  if (v == null) return null
  if (v instanceof Date) return v.toISOString().slice(0, 10)
  if (typeof v === 'string') return v.slice(0, 10)
  return null
}

function maybeDate(v: unknown): Date | null {
  if (v == null) return null
  if (v instanceof Date) return v
  if (typeof v === 'string') return new Date(v)
  return null
}

function asDate(v: unknown): Date {
  if (v instanceof Date) return v
  if (typeof v === 'string') return new Date(v)
  throw new Error(`Expected date, got: ${String(v)}`)
}

function str(v: unknown): string {
  return String(v ?? '')
}

function maybeStr(v: unknown): string | null {
  return v == null ? null : String(v)
}

function bool(v: unknown): boolean {
  return Boolean(v)
}

/**
 * Safely coerce a JSONB column to an array.
 * postgres.js with unsafe() can return JSONB columns as JSON strings instead of
 * already-parsed objects. This function handles both cases.
 */
/**
 * Coerce a JSONB column to an object. Writes pass JSON.stringify(value), which postgres.js
 * stores as a JSONB string, so rows read back as '{"a":1}'. Parsing here also repairs rows
 * already stored that way.
 */
function parseJsonbObject(v: unknown): Record<string, unknown> | null {
  if (v == null) return null
  if (typeof v === 'string') {
    try {
      const parsed: unknown = JSON.parse(v)
      return parsed != null && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null
    } catch {
      return null
    }
  }
  return typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
}

function parseJsonbArray(v: unknown): unknown[] {
  if (Array.isArray(v)) return v
  if (typeof v === 'string') {
    try {
      const parsed = JSON.parse(v)
      return Array.isArray(parsed) ? parsed : []
    } catch {
      return []
    }
  }
  return []
}

export function mapAccount(row: DbRow): Account {
  return {
    id: str(row.id),
    appId: str(row.app_id),
    externalId: str(row.external_id),
    provider: maybeStr(row.provider),
    providerSub: maybeStr(row.provider_sub),
    emailNormHash: str(row.email_norm_hash),
    phoneHash: maybeStr(row.phone_hash),
    clusterId: maybeStr(row.cluster_id),
    status: str(row.status) as Account['status'],
    riskScore: num(row.risk_score),
    riskTier: str(row.risk_tier),
    hmacKeyVersion: num(row.hmac_key_version),
    createdAt: asDate(row.created_at),
    updatedAt: asDate(row.updated_at),
  }
}

export function mapSignal(row: DbRow): Signal {
  return {
    id: str(row.id),
    appId: str(row.app_id),
    accountId: str(row.account_id),
    signalType: str(row.signal_type) as Signal['signalType'],
    valueHash: str(row.value_hash),
    valueMeta: parseJsonbObject(row.value_meta),
    confidence: num(row.confidence),
    linkTier: str(row.link_tier) as Signal['linkTier'],
    source: str(row.source) as Signal['source'],
    linkable: bool(row.linkable),
    hmacKeyVersion: num(row.hmac_key_version),
    firstSeen: asDate(row.first_seen),
    lastSeen: asDate(row.last_seen),
    seenCount: num(row.seen_count),
  }
}

export function mapCluster(row: DbRow): Cluster {
  return {
    id: str(row.id),
    appId: str(row.app_id),
    memberCount: num(row.member_count),
    maxScore: maybeNum(row.max_score),
    status: str(row.status) as Cluster['status'],
    reviewedBy: maybeStr(row.reviewed_by),
    reviewedAt: maybeDate(row.reviewed_at),
    frozenAt: maybeDate(row.frozen_at),
    createdAt: asDate(row.created_at),
    updatedAt: asDate(row.updated_at),
  }
}

export function mapMergeLog(row: DbRow): MergeLogEntry {
  return {
    id: str(row.id),
    appId: str(row.app_id),
    clusterA: str(row.cluster_a),
    clusterB: str(row.cluster_b),
    mergedInto: str(row.merged_into),
    triggerSignal: str(row.trigger_signal),
    mergedAt: asDate(row.merged_at),
    recheckedAt: maybeDate(row.rechecked_at),
  }
}

export function mapDecision(row: DbRow): Decision {
  return {
    id: str(row.id),
    appId: str(row.app_id),
    accountId: str(row.account_id),
    trigger: str(row.trigger) as Decision['trigger'],
    phase: str(row.phase) as Decision['phase'],
    decision: str(row.decision) as Decision['decision'],
    scoringModelVersion: str(row.scoring_model_version),
    reasons: parseJsonbArray(row.reasons) as Decision['reasons'],
    rawScore: num(row.raw_score),
    finalScore: num(row.final_score),
    creditPolicy: parseJsonbObject(row.credit_policy),
    mode: str(row.mode) as Decision['mode'],
    failureMode: maybeStr(row.failure_mode),
    idempotencyKey: maybeStr(row.idempotency_key),
    durationMs: num(row.duration_ms),
    createdAt: asDate(row.created_at),
  }
}

export function mapGrant(row: DbRow): Grant {
  return {
    id: str(row.id),
    appId: str(row.app_id),
    accountId: str(row.account_id),
    benefitType: str(row.benefit_type),
    grantPeriod: maybeStr(row.grant_period),
    amount: num(row.amount),
    currency: str(row.currency),
    status: str(row.status) as Grant['status'],
    releasedAt: maybeDate(row.released_at),
    releaseAt: maybeDate(row.release_at),
    frozenAt: maybeDate(row.frozen_at),
    clawbackAt: maybeDate(row.clawback_at),
    expiresAt: maybeDate(row.expires_at),
    dailyCap: maybeNum(row.daily_cap),
    dailySpent: num(row.daily_spent),
    dailySpentDate: dateStr(row.daily_spent_date),
    modelTier: maybeStr(row.model_tier) as Grant['modelTier'],
    remaining: num(row.remaining),
    decisionId: maybeStr(row.decision_id),
    createdAt: asDate(row.created_at),
  }
}

export function mapAppeal(row: DbRow): Appeal {
  return {
    id: str(row.id),
    appId: str(row.app_id),
    accountId: str(row.account_id),
    grantId: maybeStr(row.grant_id),
    decisionId: maybeStr(row.decision_id),
    status: str(row.status) as Appeal['status'],
    reason: str(row.reason),
    reviewedBy: maybeStr(row.reviewed_by),
    reviewedAt: maybeDate(row.reviewed_at),
    createdAt: asDate(row.created_at),
  }
}

export function mapChallenge(row: DbRow): ChallengeToken {
  return {
    id: str(row.id),
    appId: str(row.app_id),
    token: str(row.token),
    expiresAt: asDate(row.expires_at),
    consumedAt: maybeDate(row.consumed_at),
    createdAt: asDate(row.created_at),
  }
}

export function mapAsyncJob(row: DbRow): AsyncJob {
  return {
    id: str(row.id),
    appId: str(row.app_id),
    jobType: str(row.job_type) as AsyncJob['jobType'],
    payload: parseJsonbObject(row.payload) ?? {},
    status: str(row.status) as AsyncJob['status'],
    attempts: num(row.attempts),
    maxAttempts: num(row.max_attempts),
    lockedUntil: maybeDate(row.locked_until),
    runAfter: maybeDate(row.run_after),
    cursorState: parseJsonbObject(row.cursor_state),
    error: maybeStr(row.error),
    createdAt: asDate(row.created_at),
    completedAt: maybeDate(row.completed_at),
  }
}

export function mapAudit(row: DbRow): McpAuditEntry {
  return {
    id: str(row.id),
    toolName: str(row.tool_name),
    scope: str(row.scope),
    caller: str(row.caller),
    inputHash: str(row.input_hash),
    resultSummary: str(row.result_summary),
    createdAt: asDate(row.created_at),
  }
}

export function mapSweepLease(row: DbRow): SweepLease {
  return {
    id: str(row.id),
    owner: maybeStr(row.owner),
    startedAt: maybeDate(row.started_at),
    expiresAt: asDate(row.expires_at),
    cursorState: parseJsonbObject(row.cursor_state),
  }
}

export function mapRetentionConfig(row: DbRow): RetentionConfig {
  return {
    appId: str(row.app_id),
    retentionDays: num(row.retention_days),
  }
}
