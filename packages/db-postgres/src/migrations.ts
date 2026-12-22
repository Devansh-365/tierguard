/**
 * Raw SQL migration statements for the freemium_guard schema.
 *
 * Each element is a single complete DDL or DML statement (no trailing semicolon).
 * Order matters: tables are created before their dependents.
 *
 * generateSql() joins these with ";\n\n" for ORM users.
 * migrate() runs each statement individually.
 */

export const SCHEMA_STATEMENTS: readonly string[] = [
  // 1. Schema
  `CREATE SCHEMA IF NOT EXISTS freemium_guard`,

  // 2. Own migrations tracking table (must be first)
  `CREATE TABLE IF NOT EXISTS freemium_guard.fg_migrations (
  version TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
)`,

  // 3. HMAC key rotation table
  `CREATE TABLE IF NOT EXISTS freemium_guard.fg_hmac_keys (
  version SMALLINT PRIMARY KEY,
  secret_encrypted BYTEA NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  retired_at TIMESTAMPTZ
)`,

  // 4. Accounts
  `CREATE TABLE IF NOT EXISTS freemium_guard.fg_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  app_id TEXT NOT NULL DEFAULT 'default',
  external_id TEXT NOT NULL,
  provider TEXT,
  provider_sub TEXT,
  email_norm_hash TEXT NOT NULL,
  phone_hash TEXT,
  cluster_id UUID,
  status TEXT NOT NULL DEFAULT 'active',
  risk_score SMALLINT NOT NULL DEFAULT 0,
  risk_tier TEXT NOT NULL DEFAULT 'allow',
  hmac_key_version SMALLINT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (app_id, external_id)
)`,
  `CREATE INDEX IF NOT EXISTS fg_accounts_email_idx
  ON freemium_guard.fg_accounts (app_id, email_norm_hash)`,
  `CREATE INDEX IF NOT EXISTS fg_accounts_cluster_idx
  ON freemium_guard.fg_accounts (app_id, cluster_id)`,

  // 5. Clusters
  `CREATE TABLE IF NOT EXISTS freemium_guard.fg_clusters (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  app_id TEXT NOT NULL DEFAULT 'default',
  member_count INT NOT NULL DEFAULT 1,
  max_score FLOAT8,
  status TEXT NOT NULL DEFAULT 'active',
  reviewed_by TEXT,
  reviewed_at TIMESTAMPTZ,
  frozen_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
)`,
  `CREATE INDEX IF NOT EXISTS fg_clusters_status_idx
  ON freemium_guard.fg_clusters (app_id, status)`,

  // 6. Signals (bipartite graph)
  `CREATE TABLE IF NOT EXISTS freemium_guard.fg_signals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  app_id TEXT NOT NULL DEFAULT 'default',
  account_id UUID NOT NULL REFERENCES freemium_guard.fg_accounts(id),
  signal_type TEXT NOT NULL,
  value_hash TEXT NOT NULL,
  value_meta JSONB,
  confidence FLOAT8 NOT NULL,
  link_tier TEXT NOT NULL DEFAULT 'soft',
  source TEXT NOT NULL DEFAULT 'builtin',
  linkable BOOLEAN NOT NULL DEFAULT true,
  hmac_key_version SMALLINT NOT NULL DEFAULT 1,
  first_seen TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen TIMESTAMPTZ NOT NULL DEFAULT now(),
  seen_count INT NOT NULL DEFAULT 1,
  UNIQUE (app_id, signal_type, value_hash, account_id)
)`,
  `CREATE INDEX IF NOT EXISTS fg_signals_account_idx
  ON freemium_guard.fg_signals (account_id)`,
  `CREATE INDEX IF NOT EXISTS fg_signals_lookup_idx
  ON freemium_guard.fg_signals (app_id, signal_type, value_hash)`,
  `CREATE INDEX IF NOT EXISTS fg_signals_burst_idx
  ON freemium_guard.fg_signals (app_id, signal_type, value_hash, first_seen)`,

  // 7. Merge log (CR2: 15-minute re-check tracking)
  `CREATE TABLE IF NOT EXISTS freemium_guard.fg_merge_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  app_id TEXT NOT NULL DEFAULT 'default',
  cluster_a UUID NOT NULL,
  cluster_b UUID NOT NULL,
  merged_into UUID NOT NULL,
  trigger_signal TEXT NOT NULL,
  merged_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  rechecked_at TIMESTAMPTZ
)`,
  `CREATE INDEX IF NOT EXISTS fg_merge_log_recheck_idx
  ON freemium_guard.fg_merge_log (app_id, merged_at)
  WHERE rechecked_at IS NULL`,

  // 8. Decisions (monthly partitioned)
  `CREATE TABLE IF NOT EXISTS freemium_guard.fg_decisions (
  id UUID DEFAULT gen_random_uuid(),
  app_id TEXT NOT NULL DEFAULT 'default',
  account_id UUID NOT NULL,
  trigger TEXT NOT NULL,
  phase TEXT NOT NULL DEFAULT 'sync',
  decision TEXT NOT NULL,
  scoring_model_version TEXT NOT NULL,
  reasons JSONB NOT NULL,
  raw_score FLOAT8 NOT NULL,
  final_score FLOAT8 NOT NULL,
  credit_policy JSONB,
  mode TEXT NOT NULL DEFAULT 'enforce',
  failure_mode TEXT,
  idempotency_key TEXT,
  duration_ms SMALLINT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
) PARTITION BY RANGE (created_at)`,

  // 9. Grants (credit ledger)
  //    CR4: unique index with COALESCE for Postgres 14+ compatibility
  //    (NULLS NOT DISTINCT requires Postgres 15+)
  `CREATE TABLE IF NOT EXISTS freemium_guard.fg_grants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  app_id TEXT NOT NULL DEFAULT 'default',
  account_id UUID NOT NULL,
  benefit_type TEXT NOT NULL,
  grant_period TEXT,
  amount FLOAT8 NOT NULL,
  currency TEXT NOT NULL DEFAULT 'credits',
  status TEXT NOT NULL DEFAULT 'pending',
  released_at TIMESTAMPTZ,
  release_at TIMESTAMPTZ,
  frozen_at TIMESTAMPTZ,
  clawback_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  daily_cap FLOAT8,
  daily_spent FLOAT8 NOT NULL DEFAULT 0,
  daily_spent_date DATE,
  model_tier TEXT,
  remaining FLOAT8 NOT NULL,
  decision_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS fg_grants_unique_key
  ON freemium_guard.fg_grants (
    app_id, account_id, benefit_type,
    COALESCE(grant_period, ''),
    COALESCE(decision_id::text, '')
  )`,
  `CREATE INDEX IF NOT EXISTS fg_grants_account_idx
  ON freemium_guard.fg_grants (app_id, account_id)`,
  `CREATE INDEX IF NOT EXISTS fg_grants_status_idx
  ON freemium_guard.fg_grants (app_id, account_id, status)`,

  // 10. Appeals
  `CREATE TABLE IF NOT EXISTS freemium_guard.fg_appeals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  app_id TEXT NOT NULL DEFAULT 'default',
  account_id UUID NOT NULL,
  grant_id UUID,
  decision_id UUID,
  status TEXT NOT NULL DEFAULT 'pending',
  reason TEXT NOT NULL,
  reviewed_by TEXT,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
)`,
  `CREATE INDEX IF NOT EXISTS fg_appeals_grant_idx
  ON freemium_guard.fg_appeals (grant_id)
  WHERE grant_id IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS fg_appeals_account_idx
  ON freemium_guard.fg_appeals (app_id, account_id)`,

  // 11. Challenge tokens
  `CREATE TABLE IF NOT EXISTS freemium_guard.fg_challenge_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  app_id TEXT NOT NULL DEFAULT 'default',
  token TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
)`,
  `CREATE INDEX IF NOT EXISTS fg_challenge_tokens_expires_idx
  ON freemium_guard.fg_challenge_tokens (expires_at)
  WHERE consumed_at IS NULL`,

  // 12. Async jobs queue (used only when twoPhase: true)
  `CREATE TABLE IF NOT EXISTS freemium_guard.fg_async_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  app_id TEXT NOT NULL DEFAULT 'default',
  job_type TEXT NOT NULL,
  payload JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  attempts SMALLINT NOT NULL DEFAULT 0,
  max_attempts SMALLINT NOT NULL DEFAULT 3,
  locked_until TIMESTAMPTZ,
  cursor_state JSONB,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ
)`,
  `CREATE INDEX IF NOT EXISTS fg_async_jobs_queue_idx
  ON freemium_guard.fg_async_jobs (status, locked_until)
  WHERE status IN ('pending', 'processing')`,

  // 13. MCP audit log
  `CREATE TABLE IF NOT EXISTS freemium_guard.fg_mcp_audit (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tool_name TEXT NOT NULL,
  scope TEXT NOT NULL,
  caller TEXT NOT NULL,
  input_hash TEXT NOT NULL,
  result_summary TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
)`,

  // 14. Sweep lease (singleton row for pooler-safe sweep coordination)
  `CREATE TABLE IF NOT EXISTS freemium_guard.fg_sweep_lease (
  id TEXT PRIMARY KEY DEFAULT 'singleton',
  owner TEXT,
  started_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL,
  cursor_state JSONB
)`,

  // 15. Retention config
  `CREATE TABLE IF NOT EXISTS freemium_guard.fg_retention_config (
  app_id TEXT PRIMARY KEY,
  retention_days INT NOT NULL DEFAULT 365
)`,

  // Record migration version
  `INSERT INTO freemium_guard.fg_migrations (version)
  VALUES ('001_initial')
  ON CONFLICT (version) DO NOTHING`,
]

/**
 * Migration 002: add run_after column to fg_async_jobs.
 *
 * run_after: earliest time a job may be dequeued.
 * NULL means immediately eligible (backward-compatible default).
 * The index allows efficient dequeue filtering across workers.
 */
export const MIGRATION_002_STATEMENTS: readonly string[] = [
  `ALTER TABLE freemium_guard.fg_async_jobs
   ADD COLUMN IF NOT EXISTS run_after TIMESTAMPTZ`,

  `CREATE INDEX IF NOT EXISTS fg_async_jobs_run_after_idx
   ON freemium_guard.fg_async_jobs (run_after)
   WHERE status = 'pending' AND run_after IS NOT NULL`,

  `INSERT INTO freemium_guard.fg_migrations (version)
   VALUES ('002_job_run_after')
   ON CONFLICT (version) DO NOTHING`,
]

/**
 * Migration 003: covering index on fg_grants for guard() / recordSpend().
 *
 * An index on (app_id, account_id, benefit_type, status) lets the
 * atomicDecrement UPDATE and the guard SELECT resolve the account+benefit
 * filter on the index alone without a filtered heap scan.
 */
export const MIGRATION_003_STATEMENTS: readonly string[] = [
  `CREATE INDEX IF NOT EXISTS fg_grants_guard_idx
   ON freemium_guard.fg_grants (app_id, account_id, benefit_type, status)`,

  `INSERT INTO freemium_guard.fg_migrations (version)
   VALUES ('003_grants_guard_idx')
   ON CONFLICT (version) DO NOTHING`,
]

/**
 * Generate SQL to create a decision partition for a given year/month.
 * Returns a SQL string (no trailing semicolon).
 */
export function partitionSql(year: number, month: number): string {
  const pad = (n: number): string => n.toString().padStart(2, '0')
  const name = `fg_decisions_${year}_${pad(month)}`
  const start = `${year}-${pad(month)}-01`
  const nextMonth = month === 12 ? 1 : month + 1
  const nextYear = month === 12 ? year + 1 : year
  const end = `${nextYear}-${pad(nextMonth)}-01`
  return (
    `CREATE TABLE IF NOT EXISTS freemium_guard.${name} ` +
    `PARTITION OF freemium_guard.fg_decisions ` +
    `FOR VALUES FROM ('${start}') TO ('${end}')`
  )
}

/**
 * Returns partition SQL strings for the given number of months ahead
 * starting from the given date (defaults to today).
 */
export function upcomingPartitionSql(monthsAhead = 3, from = new Date()): string[] {
  const stmts: string[] = []
  for (let i = 0; i < monthsAhead; i++) {
    const d = new Date(from)
    d.setMonth(d.getMonth() + i)
    stmts.push(partitionSql(d.getFullYear(), d.getMonth() + 1))
  }
  return stmts
}
