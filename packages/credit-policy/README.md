# @freemium-guard/credit-policy

Grant rules, guard(), recordSpend(), and the freeze/clawback lifecycle for freemium-guard.

## Overview

This package is WP3 of the freemium-guard monorepo. It provides:

- `DEFAULT_TIER_RULES` and `createCreditPolicy()` for computing grant plans from decision tiers
- `guard()` for fast pre-spend checks (no scoring; < 5ms p99 target)
- `recordSpend()` with atomic decrement (credits never go negative)
- Lifecycle helpers: freeze, appeal, clawback, delayed release, and step_up verification

All operations are pure functions or thin wrappers over `DatabasePort` from `@freemium-guard/shared`. No external dependencies beyond zod (for rule validation).

## Quick start

```ts
import {
  createCreditPolicy,
  guard,
  recordSpend,
  freezeClusterGrants,
  runClawbacks,
} from '@freemium-guard/credit-policy'
import type { CreditPolicyConfig } from '@freemium-guard/shared'

const config: CreditPolicyConfig = {
  clawbackHours: 48,
  failureMode: 'open',
  defaultGrantAmount: 1000,
  currency: 'credits',
}

// Create the policy engine (used by core inside evaluate())
const engine = createCreditPolicy(config)

// Plan a grant for a new signup in the 'allow' tier
const plan = engine.planGrant({
  appId: 'default',
  accountId: userId,
  tier: 'allow',
  score: 10,
  reasons: [],
  benefitType: 'credits',
  grantPeriod: null,
  now: new Date(),
})
// plan.status === 'released', plan.amount === 1000, plan.modelTier === 'standard'

// Before each AI call or credit-consuming action
const result = await guard({
  db,
  appId: 'default',
  accountId: userId,
  benefitType: 'credits',
  cost: 10,
})
if (!result.allowed) {
  throw new Error(result.reason ?? 'Spend blocked')
}
// Route to result.modelTier (standard / reduced / cheapest)

// After the action completes, record actual spend atomically
const spend = await recordSpend({
  db,
  appId: 'default',
  accountId: userId,
  benefitType: 'credits',
  amount: 10,
})
if (!spend.ok) {
  console.error('Spend failed:', spend.reason)
}
```

## Default tier rules

| Tier            | Amount | Delay | Daily cap | Model tier | Verification        |
| --------------- | ------ | ----- | --------- | ---------- | ------------------- |
| `allow`         | 1000   | 0h    | none      | standard   | none                |
| `allow_reduced` | 500    | 24h   | 250       | reduced    | none                |
| `step_up`       | 1000   | 0h    | none      | standard   | otp_or_card         |
| `hold`          | 1000   | 0h    | none      | cheapest   | none (admin review) |
| `deny`          | 0      | -     | -         | -          | -                   |

Override individual tiers via `createCreditPolicy(config, overrides)`. Overrides are validated with Zod before use.

## guard() rejection reasons

| Reason                 | Meaning                                          |
| ---------------------- | ------------------------------------------------ |
| `NO_GRANT`             | No grant exists for this account and benefitType |
| `GRANT_FROZEN`         | Grant is frozen pending review (ADR-6)           |
| `GRANT_EXPIRED`        | Grant has passed its expiresAt date              |
| `INSUFFICIENT_CREDITS` | Remaining credits < requested cost               |
| `DAILY_CAP_REACHED`    | Daily spend limit would be exceeded              |
| `CLUSTER_BANNED`       | Account's cluster is banned                      |

## Freeze/clawback lifecycle (ADR-6, UD5)

When a cluster merge reveals abuse after grants were released:

```
released -> frozen (immediate, via freezeClusterGrants)
   |
   +-- appeal filed (fileAppeal) -> clawback timer paused
   |     |
   |     +-- approved (resolveAppeal) -> released again
   |     +-- rejected               -> clawback proceeds
   |
   +-- 48h passes, no appeal       -> clawed_back (runClawbacks)
```

Spent credits (remaining=0, status=consumed) are never clawed back.

```ts
// Freeze all grants in a flagged cluster
await freezeClusterGrants({ db, clusterId, appId: 'default' })

// User files an appeal
const { appeal } = await fileAppeal({
  db,
  appId,
  accountId,
  grantId,
  reason: 'This is my only account',
})

// Admin resolves
await resolveAppeal({ db, appealId: appeal.id, grantId, outcome: 'approve', reviewedBy: 'admin' })

// Scheduled job: run clawbacks every hour
await runClawbacks({ db, appId: 'default', clawbackHours: 48 })
```

## Delayed grants (allow_reduced)

Grants with `delayHours > 0` start as `pending` and are released by a scheduled sweep:

```ts
// Run periodically (e.g., every 5 minutes)
await releaseDueGrants({ db, appId: 'default' })
```

## Step_up verification

```ts
// After OTP or card verification succeeds
await completeVerification({ db, grantId })
// grant.status transitions: pending -> released
```

## API reference

### createCreditPolicy(config, overrides?)

Returns a `CreditPolicyEngine` with a single pure synchronous method `planGrant(input)`.
Core calls this inside the evaluate() transaction.

### guard(params)

```ts
guard({ db, appId, accountId, benefitType, cost }): Promise<GuardResult>
```

Fast pre-spend read. Does not modify any state. Returns `GuardResult.allowed` and `modelTier` for routing.

### recordSpend(params)

```ts
recordSpend({ db, appId, accountId, benefitType, amount }): Promise<RecordSpendResult>
```

Atomic decrement only. Credits can never go negative (CR6). Returns remaining and dailyRemaining on success, or a typed failure.

### freezeClusterGrants(params)

Freeze all released and pending grants for accounts in a cluster.

### fileAppeal(params)

File a pending appeal for a frozen grant. Pauses the 48h clawback timer.

### resolveAppeal(params)

Approve (unfreeze grant) or reject (let clawback proceed) a pending appeal.

### runClawbacks(params)

Execute automatic clawbacks for frozen grants past the clawback window. Respects pending appeals.

### releaseDueGrants(params)

Release delayed grants whose releaseAt timestamp has passed.

### completeVerification(params)

Transition a step_up pending grant to released after successful verification.
