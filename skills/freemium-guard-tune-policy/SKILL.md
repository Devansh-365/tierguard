---
name: freemium-guard-tune-policy
description: "Tune a freemium-guard credit policy after reviewing a shadow report. Reads the shadow report, identifies which accounts would have been held or denied, estimates the false-positive rate, and proposes tier-rule changes (grant amounts, score thresholds, model routing). Never applies any change without your explicit confirmation. Use this skill when you have shadow-mode data and want to move from observe to enforce, or when you need to reduce false positives or tighten thresholds against credit farming."
---

# freemium-guard-tune-policy

Reads shadow data and proposes credit policy changes. This skill never applies changes on its own. Every proposed change must be reviewed and confirmed by a human before it takes effect.

## When to use this skill

- "review my shadow report and suggest policy changes"
- "tune my freemium-guard thresholds"
- "too many false positives in shadow mode"
- "lower the grant amount for new accounts"
- "adjust the hold threshold"
- After running in shadow mode for at least a few days

## Step 1: Get the shadow report

```bash
npx freemium-guard shadow-report --since 7d --json
```

Or via the MCP server (if you have it configured):

```
explain_decision for a sample of flagged users
shadow_report(window: "7d")
```

The shadow report shows:
- Total evaluations in the window
- Decision distribution: how many `allow`, `allow_reduced`, `step_up`, `hold`, `deny`
- Top reason codes contributing to non-allow decisions
- Estimated false-positive rate (accounts the system would have held or denied that you believe are legitimate)

## Step 2: Identify what to adjust

Review the report output with these questions:

1. **False positive rate**: What fraction of `hold` and `deny` decisions are on accounts you recognise as legitimate? Above 2% is a signal to loosen thresholds.
2. **Top reason codes**: Are `DEVICE_COOKIE_MATCH` or `IP_MATCH` dominating? These are soft signals with low confidence; they should not outweigh identity signals alone.
3. **Grant amounts**: Are you granting more credits than your cost model allows? Or too few, causing legitimate users to hit the daily cap immediately?
4. **Model tier routing**: Are you routing `allow_reduced` users to the cheapest model correctly?

## Step 3: Read the current policy

```bash
npx freemium-guard get-policy
```

The policy config lives in `freemium-guard.config.ts`. Key fields:

```typescript
// packages/shared/src/config/types.ts shapes
creditPolicy: {
  clawbackHours: 48,
  failureMode: 'open',
  defaultGrantAmount: 1000,
  currency: 'credits',
}
scoring: {
  evaluateTimeoutMs: 200,
  burstRateLimit: 10,
  clusterCap: 50,
}
```

Tier rules (allow, allow_reduced, step_up, hold, deny) are defined by score bands: 0-39, 40-59, 60-79, 80-89, 90-100.

## Step 4: Propose changes

Based on the shadow data, write out a proposed diff of `freemium-guard.config.ts`. Show the before and after values clearly. For example:

```
Proposed change:
  defaultGrantAmount: 1000 -> 750
  Reason: shadow report shows average abuse cluster receives 980 credits before detection;
  reducing to 750 stays below average legitimate usage (mean: 420 credits in first week)
```

Always explain the reasoning in one or two sentences per change.

## Step 5: Get human confirmation (required)

Present the full list of proposed changes and wait for explicit approval before writing any file or running any command. The confirmation must be clear and unambiguous. Do not apply changes based on a vague "looks good."

After confirmation, update `freemium-guard.config.ts` with only the agreed-upon values.

## Step 6: Switch to enforce mode (optional, human decision)

Switching from shadow to enforce is a separate human decision. When the shadow data shows a false-positive rate you are comfortable with:

```bash
# Update freemium-guard.config.ts
# mode: 'shadow' -> mode: 'enforce'
```

Do not make this change unless the human explicitly requests it after reviewing the shadow report.

## Notes on grant amounts

- Do not set `defaultGrantAmount` below the median legitimate first-week usage. That punishes real users.
- Monthly grant refreshes use `grant_period: 'YYYY-MM'`. Each month a new grant row is created for the same account.
- The `model_tier` field (`standard`, `reduced`, `cheapest`) lets you route high-risk accounts to cheaper models without blocking them.
