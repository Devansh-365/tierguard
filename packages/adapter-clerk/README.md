# @freemium-guard/adapter-clerk

Clerk webhook adapter for freemium-guard. Verifies incoming Clerk webhook payloads using the [svix](https://github.com/svix/svix-webhooks) library and runs freemium evaluation on `user.created` events.

## Quickstart

```ts
import { createFreemiumGuard } from '@freemium-guard/core'
import { createClerkAdapter } from '@freemium-guard/adapter-clerk'

const fg = createFreemiumGuard({ config, db, creditPolicy, hasher })
const adapter = createClerkAdapter(fg, {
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

## Provider limits

Clerk webhooks are asynchronous and fire after the user has already been created. This means the adapter **cannot block signups** regardless of the freemium decision. The evaluation result is returned in the response body for your own downstream logic (e.g. disabling the account, restricting access to features).

If you need to block signups before they are persisted, use the Supabase adapter with Supabase Auth instead.

The signing secret starts with `whsec_`. Never commit it to source control.
