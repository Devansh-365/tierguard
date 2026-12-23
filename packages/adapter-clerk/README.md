# @tierguard/adapter-clerk

Clerk webhook adapter for tierguard. Verifies incoming Clerk webhook payloads using the [svix](https://github.com/svix/svix-webhooks) library and runs freemium evaluation on `user.created` events.

## Quickstart

```ts
import { createTierguard } from '@tierguard/core'
import { createClerkAdapter } from '@tierguard/adapter-clerk'

const tg = createTierguard({ config, db, creditPolicy, hasher })
const adapter = createClerkAdapter(tg, {
  appId: 'my-app',
  signingSecret: process.env.CLERK_WEBHOOK_SECRET!, // from Clerk dashboard
})

// Next.js App Router example
export async function POST(req: Request) {
  return adapter.handler(req)
}
```

## Clerk setup

In your Clerk dashboard, go to **Webhooks** and create an endpoint for your URL. Subscribe to the `user.created` event. Copy the signing secret (starts with `whsec_`) and set it as `CLERK_WEBHOOK_SECRET`.

## Signature verification

The adapter uses the official `svix` package to verify the `svix-id`, `svix-timestamp`, and `svix-signature` headers. Requests with an invalid signature return `400`. Timestamps outside the 5-minute tolerance window are also rejected.

## Response codes

| Scenario | Status |
|---|---|
| Bad or missing signature | 400 |
| `user.created` with any decision | 200 (with decision in body) |
| Other event types | 200 |

## Device cookie

The device cookie (`tg_device`) is a first-party HttpOnly cookie that groups accounts opened from the same browser. Three or more accounts sharing one cookie score at least `step_up`; five or more score at least `hold`.

Because Clerk webhooks arrive from Clerk's servers (not the browser), the cookie is not present in the webhook request. The recommended pattern is to store the device ID in Clerk's `unsafeMetadata` at sign-up time so the webhook handler can read it.

### Step 1: mint the cookie and hand the ID to your sign-up page

Call `readOrMintDeviceCookie` in your Next.js middleware. It returns the browser's existing ID, or a new one plus the `Set-Cookie` header to send.

```ts
// middleware.ts
import { readOrMintDeviceCookie } from '@tierguard/adapter-clerk'
import { NextRequest, NextResponse } from 'next/server'

export function middleware(req: NextRequest) {
  const { deviceId, setCookieHeader } = readOrMintDeviceCookie(req.headers.get('cookie'))
  // Forward the ID to your pages as a request header. On a first visit the new cookie
  // is not in the request yet, so pages read the ID from here.
  const headers = new Headers(req.headers)
  headers.set('x-tg-device', deviceId)
  const res = NextResponse.next({ request: { headers } })
  if (setCookieHeader) res.headers.append('Set-Cookie', setCookieHeader)
  return res
}

// Run only on the sign-up page. On every route, parallel first-visit requests
// could each mint a different ID.
export const config = { matcher: ['/sign-up'] }
```

In the server component that renders your sign-up page, read it and pass it to the form:

```tsx
// app/sign-up/page.tsx
import { headers } from 'next/headers'

export default async function Page() {
  const deviceId = (await headers()).get('x-tg-device') ?? ''
  return <SignUpForm deviceId={deviceId} />
}
```

### Step 2: attach the device ID when the user is created

Put the ID in `unsafeMetadata` when you create the sign-up, so it is already on the user when Clerk sends the `user.created` webhook:

```tsx
// With the prebuilt component
<SignUp unsafeMetadata={{ tg_device: deviceId }} />

// Or with a custom flow
await signUp.create({ emailAddress, password, unsafeMetadata: { tg_device: deviceId } })
```

Setting it later with `clerkClient.users.updateUser` is too late: the webhook has already been scored without it.

### Step 3: webhook reads and validates the ID automatically

The webhook handler extracts `unsafe_metadata.tg_device` from the Clerk payload, validates it with the same rules as the cookie path, and passes it to `tg.evaluate()` as `browserPayload.deviceCookie`. You do not need to change your webhook handler code.

Values that do not match the expected format (`[A-Za-z0-9_-]{8,128}`) are silently discarded, so a tampered or missing value never causes an error.

The browser can change this value, so it is as strong as the cookie and no stronger: someone who edits it or clears cookies looks like a new browser. Email, phone, card and network clues still apply to them.

## Provider limits

Clerk webhooks are asynchronous and fire after the user has already been created. This means the adapter cannot block signups regardless of the freemium decision. The evaluation result is returned in the response body for your own downstream logic (for example, disabling the account or restricting access to features).

If you need to block signups before they are persisted, use the Supabase adapter with Supabase Auth instead.

The signing secret starts with `whsec_`. Never commit it to source control.
