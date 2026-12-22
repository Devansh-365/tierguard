# @freemium-guard/adapter-razorpay

Razorpay card signals and Rs 1 card check for freemium-guard step_up grants.

## Signals produced

| Signal | Type | Confidence | Link Tier |
|---|---|---|---|
| `card_fingerprint` | identity | 0.95 | hard |

**Note on Razorpay card fingerprints:** Unlike Stripe, Razorpay does not expose
a cryptographic card fingerprint in its public REST API. The `card_id` returned
by Razorpay serves as a stable per-card identifier (analogous to a Payment
Account Reference / PAR). It is used as the `card_fingerprint` raw value and
HMAC-hashed by the freemium-guard core before database storage. Raw card IDs
are never logged or persisted.

**APIs verified against official docs:**
- Create order: `POST /v1/orders` -- confirmed
- Fetch payment: `GET /v1/payments/{id}` -- confirmed
- Fetch card: `GET /v1/cards/{id}` -- confirmed
- Refund payment: `POST /v1/payments/{id}/refund` -- confirmed
- Signature verification: HMAC-SHA256(orderId + "|" + paymentId, keySecret) -- confirmed

## Installation

```bash
pnpm add @freemium-guard/adapter-razorpay
```

No Razorpay SDK required. Uses global `fetch`.

## Quick start

### Card SignalSource

```typescript
import { RazorpayClient, RazorpayCardSignalSource } from '@freemium-guard/adapter-razorpay'

const client = new RazorpayClient({
  keyId: process.env.RAZORPAY_KEY_ID!,
  keySecret: process.env.RAZORPAY_KEY_SECRET!,
})

const source = new RazorpayCardSignalSource({ client })

// In your payment success handler:
const signals = await source.collectSignals({
  appId: 'default',
  accountId: userId,
  extra: { paymentId: razorpay_payment_id },
})
```

### Rs 1 card check for step_up verification

```typescript
import { RazorpayCardCheckFlow } from '@freemium-guard/adapter-razorpay'

const cardCheck = new RazorpayCardCheckFlow({
  client,
  keySecret: process.env.RAZORPAY_KEY_SECRET!,
  db,
  hasher,
  appId: 'default',
})

// Step 1: Create order and return orderId to frontend
const { orderId } = await cardCheck.createOrder()

// Step 2: After user completes payment, verify signature + release grant
const result = await cardCheck.verifyAndRelease({
  orderId,
  paymentId: req.body.razorpay_payment_id,
  signature: req.body.razorpay_signature,
  grantId: stepUpGrantId,
  accountId: userId,
})

if (result.released) {
  // step_up grant released; user can proceed
}
// Rs 1 is automatically refunded
```

## Flow diagram

```
Frontend                   Your server                  Razorpay
   |                           |                            |
   | -- POST /verify-card -->  |                            |
   |                           | -- createOrder(100 INR) -> |
   |                           | <-- { orderId } ---------- |
   | <-- { orderId } --------- |                            |
   |                           |                            |
   | -- open Razorpay checkout |                            |
   | -- complete payment ----> |                            |
   |                           | <-- paymentId, signature   |
   |                           | verifyAndRelease()         |
   |                           |   HMAC verify sig          |
   |                           |   fetchPayment -> card_id  |
   |                           |   store card signal (hash) |
   |                           |   completeVerification     |
   |                           |   refund 100 paise         |
   | <-- grant released ------- |                            |
```

## Context fields (ctx.extra)

| Field | Type | Description |
|---|---|---|
| `paymentId` | `string` | Razorpay payment ID for card lookup |
