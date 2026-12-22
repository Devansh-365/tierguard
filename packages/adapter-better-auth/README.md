# @freemium-guard/adapter-better-auth

Better Auth integration for freemium-guard. Evaluates every sign-up for abuse signals and blocks or logs the decision.

## Quickstart (server)

```ts
import { betterAuth } from 'better-auth'
import { freemiumGuard } from '@freemium-guard/adapter-better-auth'
import { db } from './db'

export const auth = betterAuth({
  plugins: [
    freemiumGuard({
      db,
      config: {
        hmacSecret: process.env.FG_HMAC_SECRET!,
        appId: 'my-app',
        mode: 'enforce', // 'shadow' logs only, never blocks
      },
    }),
  ],
})
```

## Quickstart (client)

```ts
import { createAuthClient } from 'better-auth/client'
import { freemiumGuardClient } from '@freemium-guard/adapter-better-auth'
import { getSignupPayload } from '@freemium-guard/browser-sdk'

export const authClient = createAuthClient({
  plugins: [freemiumGuardClient({ getPayload: getSignupPayload })],
})
```

## Modes

| Mode | Behaviour |
|------|-----------|
| `shadow` (default) | Evaluates every sign-up and logs the decision. Never blocks. Safe for first install. |
| `enforce` | Blocks `deny` with HTTP 403 `FG_DENY`. Returns 403 `FG_STEP_UP` when verification is required. |

## Endpoints

| Path | Method | Description |
|------|--------|-------------|
| `/api/auth/fg/challenge` | GET | Issues a single-use browser-SDK challenge token. |
| `/api/auth/fg/decision?userId=<id>` | GET | Retrieves and clears the pending decision for a user. |

## Device cookie

The server plugin sets an HttpOnly `fg_device` cookie after every sign-up. The browser SDK reads it via the `Cookie` header on the next sign-up. The client plugin never touches it.

## Options

```ts
interface FreemiumGuardPluginOptions {
  db: DatabasePort            // required
  config?: FreemiumGuardConfigInput
  mode?: 'shadow' | 'enforce' // overrides config.mode
  creditPolicy?: CreditPolicyEngine
  hasher?: HashingPort
  runOnSignIn?: boolean       // also run evaluate() on sign-in (default: false)
}
```
