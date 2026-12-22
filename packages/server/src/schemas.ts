/**
 * Zod v4 request body schemas for every route.
 * Used for validation and OpenAPI 3.1 JSON Schema generation (z.toJSONSchema).
 */

import { z } from 'zod'

// ---------------------------------------------------------------------------
// POST /v1/evaluate
// ---------------------------------------------------------------------------

export const EvaluateBodySchema = z.object({
  appId: z.string().default('default'),
  externalId: z.string().min(1),
  provider: z.string().nullish(),
  providerSub: z.string().nullish(),
  email: z.string().nullish(),
  phone: z.string().nullish(),
  ipAddress: z.string().nullish(),
  userAgent: z.string().nullish(),
  browserPayload: z.record(z.string(), z.unknown()).nullish(),
  idempotencyKey: z.string().nullish(),
  extra: z.record(z.string(), z.unknown()).nullish(),
})

export type EvaluateBody = z.infer<typeof EvaluateBodySchema>

// ---------------------------------------------------------------------------
// POST /v1/challenge
// ---------------------------------------------------------------------------

export const ChallengeBodySchema = z.object({
  appId: z.string().default('default'),
})

export type ChallengeBody = z.infer<typeof ChallengeBodySchema>

// ---------------------------------------------------------------------------
// POST /v1/guard
// ---------------------------------------------------------------------------

export const GuardBodySchema = z.object({
  appId: z.string().default('default'),
  accountId: z.string().uuid(),
  benefitType: z.string().default('credits'),
  cost: z.number().nonnegative(),
})

export type GuardBody = z.infer<typeof GuardBodySchema>

// ---------------------------------------------------------------------------
// POST /v1/record-spend
// ---------------------------------------------------------------------------

export const RecordSpendBodySchema = z.object({
  appId: z.string().default('default'),
  accountId: z.string().uuid(),
  benefitType: z.string().default('credits'),
  amount: z.number().positive(),
})

export type RecordSpendBody = z.infer<typeof RecordSpendBodySchema>

// ---------------------------------------------------------------------------
// POST /v1/clusters/:id/split
// ---------------------------------------------------------------------------

export const SplitBodySchema = z.object({
  accountIds: z.array(z.string().uuid()).min(1),
})

export type SplitBody = z.infer<typeof SplitBodySchema>

// ---------------------------------------------------------------------------
// POST /v1/appeals
// ---------------------------------------------------------------------------

export const FileAppealBodySchema = z.object({
  appId: z.string().default('default'),
  accountId: z.string().uuid(),
  grantId: z.string().uuid(),
  reason: z.string().min(1).max(2000),
})

export type FileAppealBody = z.infer<typeof FileAppealBodySchema>

// ---------------------------------------------------------------------------
// POST /v1/appeals/:id/resolve
// ---------------------------------------------------------------------------

export const ResolveAppealBodySchema = z.object({
  outcome: z.enum(['approve', 'reject']),
  reviewedBy: z.string().optional(),
  grantId: z.string().uuid(),
})

export type ResolveAppealBody = z.infer<typeof ResolveAppealBodySchema>

// ---------------------------------------------------------------------------
// POST /v1/sweep

// ---------------------------------------------------------------------------

export const SweepBodySchema = z.object({
  appId: z.string().default('default'),
  owner: z.string().optional(),
})

export type SweepBody = z.infer<typeof SweepBodySchema>
