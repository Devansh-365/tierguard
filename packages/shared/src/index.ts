/**
 * @tierguard/shared
 *
 * Shared types, constants, error codes, ports, and utilities for tierguard.
 * This package is the foundation all other packages build against.
 * It has no runtime dependencies other than zod and node:crypto.
 *
 * Import from sub-paths for tree-shaking, or use this barrel for convenience.
 */

export type { TierguardConfigInput } from './config/define.js'
export { defineConfig, resolveConfig } from './config/define.js'
export {
  CreditPolicyConfigSchema,
  QueueConfigSchema,
  ScoringConfigSchema,
  TierguardConfigSchema,
} from './config/schema.js'
// Config types and helpers
export type {
  CreditPolicyConfig,
  QueueConfig,
  ScoringConfig,
  TierguardConfig,
} from './config/types.js'
export type { SignalCatalogueEntry } from './constants/signals.js'
// Constants
export {
  CATEGORY_CAPS,
  HARD_SIGNAL_TYPES,
  SIGNAL_CATALOGUE,
  SIGNAL_CATALOGUE_MAP,
} from './constants/signals.js'
export {
  BURST_RATE_LIMIT_DEFAULT,
  BURST_WINDOW_SECONDS,
  CLAWBACK_HOURS,
  CLUSTER_CAP_DEFAULT,
  DEFAULT_RETENTION_DAYS,
  DEVICE_SHARE_HOLD_AT,
  DEVICE_SHARE_STEP_UP_AT,
  EVALUATE_TIMEOUT_MS,
  LINKAGE_GATE_CAP,
  MERGE_RECHECK_MINUTES,
  QUEUE_POLL_INTERVAL_MS,
  SCORING_MODEL_VERSION,
  SIGNAL_LAST_SEEN_THROTTLE_HOURS,
  TIER_THRESHOLDS,
} from './constants/thresholds.js'
// Errors
export { ErrorCode, TierguardError } from './errors/index.js'
export type {
  AdapterOptions,
  AuthAdapterContract,
  EvaluateInput,
} from './ports/auth-adapter.js'
export type {
  CreditPolicyEngine,
  GrantPlan,
  GrantPlanInput,
  ModelTier,
  TierGrantRule,
  TierGrantRules,
  VerificationRequirement,
} from './ports/credit-policy.js'
// Ports
export type {
  DatabasePort,
  Tx,
  TxAccounts,
  TxAppeals,
  TxAsyncJobs,
  TxAudit,
  TxChallengeTokens,
  TxClusters,
  TxDecisions,
  TxGrants,
  TxLocks,
  TxMaintenance,
  TxMergeLog,
  TxSignals,
} from './ports/database.js'
export type { HashingPort, HmacKey } from './ports/hashing.js'
export type { OtpProvider, OtpSendResult, OtpVerifyResult } from './ports/otp.js'
export type { SignalSourceContext, SignalSourcePort } from './ports/signal-source.js'
// Domain types
export type { Account, AccountStatus, UpsertAccountData } from './types/account.js'
export type { Appeal, AppealStatus, InsertAppealData } from './types/appeal.js'
export type {
  AsyncJob,
  AsyncJobStatus,
  AsyncJobType,
  DequeueOptions,
  EnqueueJobData,
} from './types/async-job.js'
export type { ChallengeToken, InsertChallengeTokenData } from './types/challenge.js'
export type { Cluster, ClusterStatus, MergeLogEntry } from './types/cluster.js'
export type {
  Decision,
  DecisionReason,
  DecisionResponse,
  DecisionTier,
  DecisionTrigger,
  EvaluationMode,
  EvaluationPhase,
  GrantSummary,
  InsertDecisionData,
  ShadowVerdict,
} from './types/decision.js'
export { ReasonCode } from './types/decision.js'
export type {
  AtomicDecrementParams,
  AtomicDecrementResult,
  Grant,
  GrantStatus,
  InsertGrantData,
} from './types/grant.js'
export type { GuardResult, RetentionConfig, SweepLease } from './types/guard-result.js'
export type { InsertAuditData, McpAuditEntry } from './types/mcp-audit.js'
export type {
  LinkTier,
  RawSignalInput,
  Signal,
  SignalCategory,
  SignalSource,
  SignalType,
  UpsertSignalData,
} from './types/signal.js'
// Device cookie shared by the server-side adapters
export {
  buildDeviceCookieHeader,
  DEVICE_COOKIE_MAX_AGE_SECONDS,
  DEVICE_COOKIE_NAME,
  mintDeviceId,
  readDeviceCookie,
  readOrMintDeviceCookie,
} from './utils/device-cookie.js'
export { createHasher, hmacHash, hmacVerify, NodeCryptoHasher } from './utils/hmac.js'
// Utilities
export { ipv6Prefix64, normalizeEmail, normalizePhone, stableId } from './utils/normalize.js'
export type { VerifiedSignalInput } from './utils/record-verified-signals.js'
