# @freemium-guard/adapter-stripe

Stripe card signals for freemium-guard. Extracts card fingerprint and payment
signals from Stripe PaymentMethod objects, verifies webhook signatures, and
optionally integrates with Stripe Radar Account Evaluations.

## Signals produced

| Signal | Type | Confidence | Link Tier | Source |
|---|---|---|---|---|
| `card_fingerprint` | identity | 0.95 | hard | `stripe_radar` |
| `bin_last4_expiry` | payment | 0.80 | soft | `stripe_radar` |
| `billing_name_postal` | payment | 0.45 | soft | `stripe_radar` |
| `radar_multi_account` | external | 0.85 | soft, non-linkable | `stripe_radar` |

**Privacy:** Raw card data and billing names are NEVER logged or stored. The
`rawValue` in each `RawSignalInput` is passed to the freemium-guard core which
applies HMAC-SHA256 before database storage. Only hashes reach the database.

## Installation

```bash
pnpm add @freemium-guard/adapter-stripe
pnpm add stripe  # peer dependency
```

## Quick start

```typescript
import Stripe from 'stripe'
import { StripeSignalSource, StripeWebhookHelper } from '@freemium-guard/adapter-stripe'

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!)

// Signal source: pass to freemium-guard evaluate() options
const stripeSource = new StripeSignalSource({ stripe })

// In your signup handler:
const signals = await stripeSource.collectSignals({
  appId: 'default',
  accountId: userId,
  extra: { paymentMethodId: req.body.paymentMethodId },
})

// Webhook handler for setup_intent.succeeded:
const helper = new StripeWebhookHelper({
  stripe,
  webhookSecret: process.env.STRIPE_WEBHOOK_SECRET!,
})

// In your webhook route (body must be raw Buffer):
const event = helper.constructEvent(req.rawBody, req.headers['stripe-signature'])
const pmId = helper.extractPaymentMethodId(event)
if (pmId) {
  await evaluate({ ..., signals: await stripeSource.collectSignals({ ..., extra: { paymentMethodId: pmId } }) })
}
```

## SetupIntent expand

You can also pass a `setupIntentId` in `ctx.extra` and the adapter will expand
the `payment_method` automatically:

```typescript
extra: { setupIntentId: 'seti_xxx' }
```

## Radar Account Evaluations (experimental)

> **Experimental:** The Stripe Radar Account Evaluations API shape could not
> be confirmed from public Stripe documentation. This feature is behind a
> pluggable interface. Do not use in production without first validating the
> endpoint and response fields against your Stripe account configuration.

```typescript
import { RadarAccountEvaluationsSource } from '@freemium-guard/adapter-stripe'
import type { RadarEvaluationsProvider } from '@freemium-guard/adapter-stripe'

// Implement this against the actual Radar endpoint in your account:
const radarProvider: RadarEvaluationsProvider = {
  async evaluate(paymentMethodId) {
    // Replace with the confirmed Radar API call for your account tier
    return null
  },
}

const radarSource = new RadarAccountEvaluationsSource(radarProvider)
```

The `radar_multi_account` signal is non-linkable: it contributes direct
evidence points but does NOT trigger cluster merges. This is intentional per
plan section 3.3 (linkable: false for external verdicts).

## Context fields (ctx.extra)

| Field | Type | Description |
|---|---|---|
| `paymentMethodId` | `string` | Fetch PM directly |
| `setupIntentId` | `string` | Expand PM from SetupIntent |

Pass one or the other; `setupIntentId` takes precedence.

## Notes on BIN extraction

Stripe exposes `card.last4`, `card.exp_month`, and `card.exp_year` on all
PaymentMethod objects. The first 6 digits of the card number (BIN/IIN) are not
universally accessible without Stripe's extended card details feature. This
adapter uses `last4:exp_month:exp_year` as the `bin_last4_expiry` signal value,
which is a sufficient soft identifier for clustering purposes.
