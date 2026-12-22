# @freemium-guard/adapter-supabase

Supabase Auth webhook adapter for freemium-guard. Verifies incoming Supabase Auth Hook payloads using the Standard Webhooks signature scheme (HMAC-SHA256) and runs freemium evaluation.

## Quickstart

```ts
import { createFreemiumGuard } from '@freemium-guard/core'
import { createSupabaseAdapter } from '@freemium-guard/adapter-supabase'

const fg = createFreemiumGuard({ config, db, creditPolicy, hasher })
const adapter = createSupabaseAdapter(fg, {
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

## Provider limits

Supabase Auth Hooks fire synchronously on signup. Returning a non-2xx status code will prevent the user from being created. This means the adapter can block signups in `enforce` mode.

The webhook secret is a base64-encoded HMAC key. Never commit it to source control.
