# @freemium-guard/adapter-express

Express middleware and Fastify plugin for freemium-guard. Protects AI or credit-gated routes by checking available credits before the request handler runs.

## Quickstart (Express)

```ts
import express from 'express'
import { guardMiddleware } from '@freemium-guard/adapter-express'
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

## Quickstart (Fastify)

```ts
import Fastify from 'fastify'
import { fastifyFreemiumGuard } from '@freemium-guard/adapter-express'
import { db } from './db'

const fastify = Fastify()

await fastify.register(fastifyFreemiumGuard, {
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
| `db` | `DatabasePort` | The freemium-guard database instance |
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

This middleware performs a pre-spend credit check using `guard()` from `@freemium-guard/credit-policy`. It does not handle authentication; use your existing auth middleware before this one to ensure `getAccountId` can read a valid account ID from the request. The `getAccountId` function must return the **internal** account UUID (not the external/provider ID).
