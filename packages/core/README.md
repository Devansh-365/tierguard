# @freemium-guard/core

Scoring engine, cluster union-find, single-phase and two-phase evaluate, burst rate limit, anti-tamper challenge tokens, and the `createFreemiumGuard` facade.

## Install

```bash
pnpm add @freemium-guard/core
```

## Quick start

```typescript
import { createFreemiumGuard } from '@freemium-guard/core'
import { NodeCryptoHasher, defineConfig } from '@freemium-guard/shared'
import { myDb } from './db.js' // DatabasePort implementation
import { myCreditPolicy } from './policy.js' // CreditPolicyEngine implementation

const fg = createFreemiumGuard({
  config: defineConfig({ hmacSecret: process.env.FG_HMAC_SECRET! }),
  db: myDb,
  creditPolicy: myCreditPolicy,
  hasher: new NodeCryptoHasher([{ version: 1, secret: process.env.FG_HMAC_SECRET! }]),
})

// On signup
const decision = await fg.evaluate({
  appId: 'default',
  externalId: userId,
  email: userEmail,
  ipAddress: req.ip,
  userAgent: req.headers['user-agent'],
})

if (decision.tier === 'allow') {
  // Grant full benefits
} else if (decision.tier === 'step_up') {
  // Require phone OTP or card verification
} else if (decision.tier === 'hold') {
  // Queue for human review
} else if (decision.tier === 'deny') {
  // Block the signup
}
```

## Scoring model

The scoring engine uses a category-capped noisy-OR hybrid (section 3.4 of the architecture plan):

1. Non-linkable signals (BotD verdict, ASN) add direct points.
2. Linkable signals use bipartite fan-out: points come from co-sharing accounts. Crowding decay `p / sqrt(n - 1)` applies to soft signals (many accounts sharing a college WiFi IP each get low points per account; two accounts sharing a card fingerprint each get full points).
3. Per-category caps prevent any one category from dominating.
4. Linkage gate: score is capped at 60 if no IDENTITY or DEVICE linkage was found.
5. Cluster abuse bonus: +20 to IDENTITY if the cluster has 3+ members who have each claimed benefits.

## Decision tiers

| Score     | Tier          | Meaning                                           |
| --------- | ------------- | ------------------------------------------------- |
| 0 to 39   | allow         | Full benefit granted                              |
| 40 to 59  | allow_reduced | Reduced benefit (lower model tier, smaller grant) |
| 60 to 79  | step_up       | Phone OTP or card verification required           |
| 80 to 89  | hold          | Human review pending                              |
| 90 to 100 | deny          | Benefit denied                                    |

## Farm detection rule

A "farm" is a group of accounts that share a verified hard identity signal (phone number, card fingerprint, or OAuth identity) in order to claim free benefits multiple times. freemium-guard detects farms at the moment a hard signal is verified, even if the accounts signed up weeks apart.

### How it works

When a user completes a verification step (OTP, card check, or OAuth login), the adapters call `guard.recordVerifiedSignals()`. The engine takes the following steps:

1. **Lock and upsert.** It acquires an advisory lock on each hard signal being recorded, then stores the HMAC-hashed signal value. Raw phone numbers, card IDs, and OAuth subjects never touch the database.

2. **Cluster merge.** If another account has already verified the same signal, freemium-guard links the two accounts into a shared cluster using a union-find algorithm. If a cluster already exists for either account, the two clusters are merged into one.

3. **Farm confirmed.** A merge at this stage means a verified identity credential was used by more than one account. freemium-guard treats this as a confirmed abuse signal:
   - The cluster is marked **flagged**.
   - The engine identifies the oldest account in the cluster by signup date. That account is treated as the original user and its credits are left untouched.
   - Every other cluster member has its unused (released, unspent) credit grants **frozen** immediately. Credits that were already spent are never charged back.
   - A decision record with trigger `late_signal` is written for the joining account, capturing the updated risk score and reasons.

4. **Cluster cap.** If the total number of accounts in the cluster exceeds the configured `clusterCap` (default 50), the entire cluster is flagged and all grants for all members are frozen, regardless of signup order.

5. **Clawback window.** Frozen grants are automatically clawed back 48 hours after freezing unless the account holder files an appeal. The clawback is processed by `runClawbacks()`, which you can call from a cron job.

### Why oldest wins

Freemium farming typically works by creating extra accounts after an initial legitimate signup. The oldest account in a cluster is most likely the genuine user. Protecting the oldest account prevents false positives from punishing a real user who shared a device or household with someone who later abused the system.

### How to call it from an adapter

```typescript
// After verifying a phone, card, or OAuth credential:
const result = await guard.recordVerifiedSignals({
  appId: 'your-app',
  accountId: userId,
  signals: [
    {
      signalType: 'card_fingerprint',  // or 'phone', 'oauth_sub'
      valueHash: hasher.hash(rawValue, hasher.activeKeyVersion),
      confidence: 0.95,
      hmacKeyVersion: hasher.activeKeyVersion,
      linkable: true,
    },
  ],
})

if (result.frozen) {
  // This account joined a farm cluster.
  // Its own grants are frozen; result.frozenGrantIds lists them.
  // The original user (oldest account) is unaffected.
}
```

The adapters (`adapter-otp`, `adapter-razorpay`, `adapter-stripe`) handle hashing and calling this method automatically. You pass a `guard` instance when constructing each adapter.

## Anti-tamper challenge tokens

```typescript
// Server: issue a challenge token before the signup form is submitted
const token = await fg.issueChallenge(appId)

// Client: embed token in the signup payload (via browser SDK)
// Server: verify on signup
const result = await fg.verifyChallenge(token, appId)
if (!result.valid) {
  // Challenge failed; use token-less evaluation
}
```

## Emergency cluster split

```typescript
// When a cluster merge is a false positive:
const { newCluster, unfrозенGrantIds } = await fg.splitCluster(clusterId, [accountId1, accountId2])
```

## Two-phase evaluate (opt-in)

Set `twoPhase: true` in config to enable async soft-signal enrichment. Phase 1 returns immediately using only hard signals and precomputed scores. Phase 2 is called by the queue worker.

```typescript
import { runPhase2 } from '@freemium-guard/core'

// In your queue worker (packages/queue):
await runPhase2(job, { config, db, creditPolicy })
```

## Privacy

freemium-guard never stores raw PII. All email addresses, phone numbers, and IP addresses are HMAC-SHA256 hashed with a versioned server secret before storage. The host application owns the PII; this library stores only hashed signal values and an opaque external ID.
