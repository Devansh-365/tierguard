import { z } from 'zod'
import {
  BURST_RATE_LIMIT_DEFAULT,
  BURST_WINDOW_SECONDS,
  CLAWBACK_HOURS,
  CLUSTER_CAP_DEFAULT,
  DEFAULT_RETENTION_DAYS,
  EVALUATE_TIMEOUT_MS,
  QUEUE_POLL_INTERVAL_MS,
} from '../constants/thresholds.js'

export const ScoringConfigSchema = z.object({
  evaluateTimeoutMs: z.number().int().positive().default(EVALUATE_TIMEOUT_MS),
  burstRateLimit: z.number().int().positive().default(BURST_RATE_LIMIT_DEFAULT),
  burstWindowSeconds: z.number().int().positive().default(BURST_WINDOW_SECONDS),
  clusterCap: z.number().int().positive().default(CLUSTER_CAP_DEFAULT),
  hmacKeyVersion: z.number().int().positive().default(1),
})

export const CreditPolicyConfigSchema = z.object({
  clawbackHours: z.number().int().positive().default(CLAWBACK_HOURS),
  failureMode: z.enum(['open', 'closed']).default('open'),
  defaultGrantAmount: z.number().positive().default(1000),
  currency: z.string().default('credits'),
})

export const QueueConfigSchema = z.object({
  pollIntervalMs: z.number().int().positive().default(QUEUE_POLL_INTERVAL_MS),
  batchSize: z.number().int().positive().default(10),
  maxAttempts: z.number().int().positive().default(3),
})

export const FreemiumGuardConfigSchema = z.object({
  appId: z.string().min(1).default('default'),
  hmacSecret: z.string().min(32, 'HMAC secret must be at least 32 characters'),
  databaseUrl: z.string().url().optional(),
  mode: z.enum(['shadow', 'enforce']).default('shadow'),
  twoPhase: z.boolean().default(false),
  scoring: ScoringConfigSchema.default(() => ({
    evaluateTimeoutMs: EVALUATE_TIMEOUT_MS,
    burstRateLimit: BURST_RATE_LIMIT_DEFAULT,
    burstWindowSeconds: BURST_WINDOW_SECONDS,
    clusterCap: CLUSTER_CAP_DEFAULT,
    hmacKeyVersion: 1,
  })),
  creditPolicy: CreditPolicyConfigSchema.default(() => ({
    clawbackHours: CLAWBACK_HOURS,
    failureMode: 'open' as const,
    defaultGrantAmount: 1000,
    currency: 'credits',
  })),
  queue: QueueConfigSchema.default(() => ({
    pollIntervalMs: QUEUE_POLL_INTERVAL_MS,
    batchSize: 10,
    maxAttempts: 3,
  })),
  retentionDays: z.number().int().positive().default(DEFAULT_RETENTION_DAYS),
})
