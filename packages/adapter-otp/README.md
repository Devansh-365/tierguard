# @freemium-guard/adapter-otp

Phone OTP verification for freemium-guard step_up grants. Includes Twilio
Verify and MSG91 (India) reference implementations plus a pluggable interface.

## Signals produced

| Signal | Type | Confidence | Link Tier |
|---|---|---|---|
| `phone` | identity | 0.85 | hard |

Raw phone numbers are NEVER logged or stored. They are normalized to E.164,
then HMAC-hashed via HashingPort before the signal reaches the database.

## Providers

| Provider | Channel | Docs verified |
|---|---|---|
| `TwilioVerifyProvider` | SMS / call / WhatsApp | Yes - Twilio Verify API v2 |
| `MSG91Provider` | SMS (India-first) | Yes - MSG91 OTP API v5 |

## Installation

```bash
pnpm add @freemium-guard/adapter-otp
```

No Twilio or MSG91 SDKs required. Both providers use global `fetch`.

## Quick start

### Twilio Verify

```typescript
import { TwilioVerifyProvider, OtpVerificationService } from '@freemium-guard/adapter-otp'

const provider = new TwilioVerifyProvider({
  accountSid: process.env.TWILIO_ACCOUNT_SID!,
  authToken: process.env.TWILIO_AUTH_TOKEN!,
  serviceSid: process.env.TWILIO_VERIFY_SERVICE_SID!,
  channel: 'sms',
})

const service = new OtpVerificationService({
  provider,
  db,
  hasher,
  appId: 'default',
  defaultCountryCode: '91', // India default; set to '1' for US
})

// Step 1: Send OTP
const send = await service.sendOtp(req.body.phone)
// Store send.verificationId in session; return success to client

// Step 2: Verify OTP + release step_up grant
const result = await service.verifyAndRelease({
  rawPhone: req.body.phone,
  code: req.body.otp,
  verificationId: session.verificationId,
  grantId: stepUpGrantId,
  accountId: userId,
})

if (result.released) {
  // step_up grant released; user can access the benefit
}
```

### MSG91 (India)

```typescript
import { MSG91Provider, OtpVerificationService } from '@freemium-guard/adapter-otp'

const provider = new MSG91Provider({
  authKey: process.env.MSG91_AUTH_KEY!,
  templateId: process.env.MSG91_TEMPLATE_ID!,
  otpLength: 6,
  otpExpiry: 10,
})

// Same OtpVerificationService interface as above
```

### Custom provider

Implement the `OtpProvider` interface from `@freemium-guard/shared`:

```typescript
import type { OtpProvider } from '@freemium-guard/shared'

class MyCustomProvider implements OtpProvider {
  readonly name = 'my_sms_provider'

  async sendOtp(phone: string) {
    // E.164 phone is passed in
    // ...
    return { success: true, verificationId: 'your_id' }
  }

  async verifyOtp(verificationId: string, code: string) {
    // ...
    return { success: true }
  }
}
```

## Rate limiting

OTP sends are rate limited per phone hash by default: 3 sends per hour per
phone number. The key is the HMAC hash of the normalized phone (not the raw
number).

For distributed deployments (k8s, serverless), implement the `OtpRateLimiter`
interface against Redis or Upstash:

```typescript
import type { OtpRateLimiter } from '@freemium-guard/adapter-otp'

class RedisRateLimiter implements OtpRateLimiter {
  checkAndRecord(phoneHash: string): boolean {
    // Use Redis INCR + EXPIRE for sliding window
  }
}

const service = new OtpVerificationService({
  provider,
  db, hasher, appId: 'default',
  rateLimiter: new RedisRateLimiter(),
})
```

## Twilio verificationId format

This adapter stores the verification SID and phone number together as
`sid:phone` in the `verificationId` field (e.g. `VEabc123:+919876543210`).
This is required because Twilio's VerificationCheck endpoint accepts the
`To` phone number for validation, not just the SID. Store the full
`verificationId` from `sendOtp` in your session and pass it to
`verifyAndRelease` unchanged.

## Phone normalization

Phones are normalized to E.164 via `normalizePhone` from
`@freemium-guard/shared`. The `defaultCountryCode` defaults to `'91'` (India).
Pass `defaultCountryCode: '1'` for US-primary deployments.

```
'9876543210'    -> '+919876543210'  (10 digits + default country code)
'09876543210'   -> '+919876543210'  (leading 0 treated as local)
'+14155550100'  -> '+14155550100'   (already E.164, unchanged)
```
