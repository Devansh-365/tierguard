# @tierguard/adapter-express

Express middleware and Fastify plugin for tierguard. Protects AI or credit-gated routes by checking available credits before the request handler runs.

## Quickstart (Express)

```ts
import express from 'express'
import { guardMiddleware } from '@tierguard/adapter-express'
import { db } from './db'

const app = express()

app.post(
  '/api/ai/generate',
  guardMiddleware({
    db,
    appId: 'my-app',
    mode: 'enforce',       // 'enforce' | 'shadow' (default: 'enforce')
    getAccountId: (req) => req.user.accountId,  // return internal account UUID
    cost: 1,
    benefitType: 'credits',
  }),
  async (req, res) => {
    // req.guardResult is available here
    res.json({ result: '...' })
  },
)
```

When credits are exhausted, the middleware responds with `402 Payment Required`. In `shadow` mode it always calls `next()` regardless of credits.

## Sign-up evaluation and the device cookie

Put `signupEvaluateMiddleware` in front of your sign-up route. It scores the sign-up and manages the `tg_device` cookie, a first-party HttpOnly cookie that groups accounts opened from the same browser. Three or more accounts on one cookie score at least `step_up`; five or more score at least `hold`.

```ts
import { signupEvaluateMiddleware, type EvaluatedRequest } from '@tierguard/adapter-express'

app.post(
  '/auth/signup',
  signupEvaluateMiddleware({
    tg,
    appId: 'my-app',
    mode: 'enforce',
    getExternalId: (req) => req.body.userId,
    getEmail: (req) => req.body.email,
  }),
  (req, res) => {
    const decision = (req as EvaluatedRequest).tgDecision
    if (decision?.tier === 'step_up') return res.json({ next: 'verify_phone' })
    res.json({ ok: true })
  },
)
```

When the browser has no cookie yet, the middleware creates an ID, scores the sign-up with it and sets it on the response with `res.append`, so other cookies you set are kept. The first account from a browser is grouped with the ones after it. It also forwards the `x-tg-fingerprint` and `x-tg-challenge` headers from the browser SDK.

In `enforce` mode, `deny` and `hold` get a 403 and your handler does not run. `step_up` reaches your handler with its credits pending until the account verifies. In `shadow` mode every sign-up goes through. If scoring throws, the request goes through too.

## Quickstart (Fastify)

```ts
import Fastify from 'fastify'
import { fastifyTierguard } from '@tierguard/adapter-express'
import { db } from './db'

const fastify = Fastify()

await fastify.register(fastifyTierguard, {
  db,
  appId: 'my-app',
  mode: 'enforce',
  getAccountId: (req) => req.user.accountId,
  cost: 1,
  benefitType: 'credits',
})

fastify.post('/api/ai/generate', async (req, reply) => {
  reply.send({ result: '...' })
})
```

## Options

| Option | Type | Description |
|---|---|---|
| `db` | `DatabasePort` | The tierguard database instance |
| `appId` | `string` | Your application ID |
| `mode` | `'enforce' \| 'shadow'` | Whether to block or just observe. Default: `'enforce'` |
| `getAccountId` | `(req) => string` | Extract the internal account UUID from the request |
| `cost` | `number` | Credit cost per request. Default: `1` |
| `benefitType` | `string` | Benefit type to check. Default: `'credits'` |
| `onDenied` | `(req, res, result) => void` | Custom handler for denied requests |

## `req.guardResult`

The middleware attaches the `GuardResult` to `req.guardResult`:

```ts
interface GuardResult {
  allowed: boolean
  remainingCredits: number
  dailyRemaining: number
  modelTier: string
  reason: string
}
```

## Failure behavior

The middleware fails open on errors: if `guard()` throws for any reason, `next()` is called and the request proceeds. This prevents your app from going down if the freemium database is unavailable.

## Provider limits

This middleware performs a pre-spend credit check using `guard()` from `@tierguard/credit-policy`. It does not handle authentication; use your existing auth middleware before this one to ensure `getAccountId` can read a valid account ID from the request. The `getAccountId` function must return the **internal** account UUID (not the external/provider ID).
