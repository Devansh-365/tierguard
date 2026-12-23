# @tierguard/adapter-supabase

Supabase Auth webhook adapter for tierguard. Verifies incoming Supabase Auth Hook payloads using the Standard Webhooks signature scheme (HMAC-SHA256) and runs freemium evaluation.

## Quickstart

```ts
import { createTierguard } from '@tierguard/core'
import { createSupabaseAdapter } from '@tierguard/adapter-supabase'

const tg = createTierguard({ config, db, creditPolicy, hasher })
const adapter = createSupabaseAdapter(tg, {
  appId: 'my-app',
  webhookSecret: process.env.SUPABASE_WEBHOOK_SECRET!, // from Supabase dashboard
})

// Next.js App Router example
export async function POST(req: Request) {
  return adapter.handler(req)
}
```

## Supabase setup

In your Supabase project, go to **Authentication > Hooks** and add a hook for the `signup` event pointing to your endpoint URL. Copy the signing secret and set it as `SUPABASE_WEBHOOK_SECRET`.

## Signature verification

Supabase Auth Hooks follow the [Standard Webhooks](https://www.standardwebhooks.com/) specification. The adapter verifies the `webhook-id`, `webhook-timestamp`, and `webhook-signature` headers using HMAC-SHA256 (via Node.js `node:crypto`). No third-party signing library is needed.

Requests with an invalid or missing signature return `401`. Timestamps outside the 5-minute tolerance window are rejected.

## Response codes

| Scenario | Status |
|---|---|
| Bad or missing signature | 401 |
| Malformed JSON body | 400 |
| `deny` or `hold` in enforce mode | 403 |
| All other outcomes | 200 |

## Device cookie

The device cookie (`tg_device`) is a first-party HttpOnly cookie that groups accounts opened from the same browser. Three or more accounts sharing one cookie score at least `step_up`; five or more score at least `hold`.

Because Supabase Auth Hooks arrive from Supabase's servers (not the browser), the cookie is not present in the webhook request. The recommended pattern is to include the device ID in `user_metadata` when the user signs up so the webhook handler can read it.

### Step 1: mint the cookie and hand the ID to your sign-up page

Call `readOrMintDeviceCookie` in your Next.js middleware. It returns the browser's existing ID, or a new one plus the `Set-Cookie` header to send.

```ts
// middleware.ts
import { readOrMintDeviceCookie } from '@tierguard/adapter-supabase'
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

### Step 2: pass the device ID in user_metadata at sign-up

Include `tg_device` in the `data` option of `supabase.auth.signUp()`:

```ts
const { error } = await supabase.auth.signUp({
  email,
  password,
  options: {
    data: { tg_device: deviceId },
  },
})
```

### Step 3: webhook reads and validates the ID automatically

The webhook handler extracts `user_metadata.tg_device` from the Supabase payload, validates it with the same rules as the cookie path, and passes it to `tg.evaluate()` as `browserPayload.deviceCookie`. You do not need to change your webhook handler code.

Values that do not match the expected format (`[A-Za-z0-9_-]{8,128}`) are silently discarded, so a tampered or missing value never causes an error.

The browser can change this value, so it is as strong as the cookie and no stronger: someone who edits it or clears cookies looks like a new browser. Email, phone, card and network clues still apply to them.

## Provider limits

Supabase Auth Hooks fire synchronously on signup. Returning a non-2xx status code will prevent the user from being created. This means the adapter can block signups in `enforce` mode. The `step_up` tier returns 200 and does not block signup; use that signal in your application to trigger an additional verification step before releasing credits.

The webhook secret is a base64-encoded HMAC key. Never commit it to source control.
