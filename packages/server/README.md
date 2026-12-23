# @tierguard/server

Optional standalone HTTP API for non-JS backends: Python, Go, Rails, Laravel, PHP. Built on [Hono](https://hono.dev).

If your backend is TypeScript or JavaScript, import the library directly instead. This package adds an HTTP hop and is meant for polyglot stacks where you cannot run Node.js in the same process.

## Routes

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| GET | /v1/health | none | Liveness probe |
| GET | /openapi.json | none | OpenAPI 3.1 spec |
| POST | /v1/evaluate | read | Full scoring + credit policy |
| POST | /v1/challenge | read | Issue anti-tamper challenge token |
| POST | /v1/guard | read | Pre-spend credit check |
| POST | /v1/record-spend | write | Atomic credit deduction |
| POST | /v1/signals | write | Record a card, phone, email or OAuth clue learned after sign-up |
| GET | /v1/accounts/:id | read | Account metadata (PII redacted) |
| GET | /v1/clusters | read | List clusters |
| GET | /v1/clusters/:id | read | Get cluster by ID |
| POST | /v1/clusters/:id/split | write | Emergency cluster split |
| POST | /v1/grants/:id/unfreeze | write | Manually unfreeze a grant |
| POST | /v1/appeals | write | File an appeal |
| POST | /v1/appeals/:id/resolve | write | Approve or reject an appeal |
| POST | /v1/sweep | write | Release grants, run clawbacks, recheck merges |

## Authentication

All routes except `/v1/health` and `/openapi.json` require a `Bearer` token in the `Authorization` header.

Two key types:

- **Read keys**: Allow non-mutating operations (GET routes + evaluate, guard).
- **Write keys**: Allow mutating operations (record-spend, signals, split, unfreeze, appeals, sweep). Write keys also satisfy read auth.

Comparison is constant-time (`timingSafeEqual`) to prevent timing attacks.

## Quick start (Node.js)

```bash
DATABASE_URL=postgres://user:pass@localhost:5432/mydb \
TIERGUARD_HMAC_SECRET=$(openssl rand -hex 32) \
TIERGUARD_READ_KEY=rk_my_read_key_at_least_16_chars \
TIERGUARD_WRITE_KEY=wk_my_write_key_at_least_16_chars \
  npx @tierguard/server
```

Environment variables:

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `DATABASE_URL` | yes | - | Postgres connection string |
| `TIERGUARD_HMAC_SECRET` | yes | - | HMAC secret for PII hashing. Run `openssl rand -hex 32` to generate |
| `TIERGUARD_READ_KEY` | one key form | - | A read-only bearer key, 16+ characters |
| `TIERGUARD_WRITE_KEY` | one key form | - | A read and write bearer key, 16+ characters |
| `TIERGUARD_API_KEYS` | one key form | - | JSON with several keys: `{"read":["key1"],"write":["key2"]}`. Merged with the single keys if both are set. |
| `TIERGUARD_APP_ID` | no | `default` | App identifier |
| `TIERGUARD_MODE` | no | `shadow` | `shadow` or `enforce` |
| `PORT` | no | `3000` | HTTP port |

## Library usage (bring your own runtime)

```typescript
import { createServer } from '@tierguard/server'
import { serve } from '@hono/node-server'
import { createPostgresDatabase } from '@tierguard/db-postgres'
import { createCreditPolicy } from '@tierguard/credit-policy'
import { resolveConfig } from '@tierguard/shared'

const db = createPostgresDatabase(process.env.DATABASE_URL!)
const config = resolveConfig({ hmacSecret: process.env.TIERGUARD_HMAC_SECRET! })
const creditPolicy = createCreditPolicy(config.creditPolicy)

const app = createServer({
  db,
  config,
  creditPolicy,
  apiKeys: {
    read: ['rk_my_read_key'],
    write: ['wk_my_write_key'],
  },
})

serve({ fetch: app.fetch, port: 3000 })
```

## curl examples

### Evaluate a signup

Required fields: `appId`, `externalId`. All others are optional and improve detection accuracy.

```bash
curl -X POST http://localhost:3000/v1/evaluate \
  -H "Authorization: Bearer rk_my_read_key" \
  -H "Content-Type: application/json" \
  -d '{
    "appId": "default",
    "externalId": "user_abc123",
    "email": "alice@example.com",
    "ipAddress": "1.2.3.4",
    "userAgent": "Mozilla/5.0 ...",
    "phone": "+15550001234",
    "provider": "google",
    "providerSub": "google-uid-optional",
    "browserPayload": { "deviceCookie": "from-the-browser-sdk", "fingerprintHash": "from-the-browser-sdk" }
  }'
```

> Only `externalId` is required. Unknown fields are ignored, so check the spelling: it's `phone`, not `phoneNumber`, and device clues go inside `browserPayload`.

```json
{
  "decisionId": "5d0c1a7e-...",
  "accountId": "9b3f2c41-...",
  "tier": "allow",
  "score": 0,
  "reasons": [],
  "phase": "sync",
  "evaluationDurationMs": 12,
  "mode": "enforce",
  "grant": { "grantId": "c2e8...", "amount": 1000, "benefitType": "credits", "status": "released", "isNew": true },
  "error": null,
  "shadow": null
}
```

In shadow mode `tier` is always `allow` and `score` is `0`; the `shadow` field holds the verdict enforce mode would have given.

### Record a clue that arrived later (write key required)

```bash
curl -X POST http://localhost:3000/v1/signals \
  -H "Authorization: Bearer wk_my_write_key" \
  -H "Content-Type: application/json" \
  -d '{
    "appId": "default",
    "accountId": "uuid-of-account",
    "signals": [{ "type": "phone", "value": "+15550001234" }]
  }'
```

```json
{ "merged": false, "frozen": false, "clusterId": null, "frozenGrantIds": [], "tier": "allow", "score": 0, "reasons": [] }
```

`type` is `card_fingerprint`, `phone`, `email_norm` or `oauth_sub` (`provider:sub`). Values are hashed on the server. A clue that links the account to an existing group flags the group and freezes the unused credits of every account except the oldest.

### Pre-spend guard check

```bash
curl -X POST http://localhost:3000/v1/guard \
  -H "Authorization: Bearer rk_my_read_key" \
  -H "Content-Type: application/json" \
  -d '{
    "appId": "default",
    "accountId": "uuid-of-account",
    "benefitType": "credits",
    "cost": 10
  }'
```

```json
{
  "allowed": true,
  "remainingCredits": 990,
  "dailyRemaining": 9007199254740991,
  "modelTier": "standard",
  "reason": null
}
```

### Record actual spend

```bash
curl -X POST http://localhost:3000/v1/record-spend \
  -H "Authorization: Bearer wk_my_write_key" \
  -H "Content-Type: application/json" \
  -d '{
    "appId": "default",
    "accountId": "uuid-of-account",
    "benefitType": "credits",
    "amount": 10
  }'
```

```json
{ "ok": true, "remaining": 980, "dailyRemaining": 9007199254740991 }
```

### File an appeal (write key required)

```bash
curl -X POST http://localhost:3000/v1/appeals \
  -H "Authorization: Bearer wk_my_write_key" \
  -H "Content-Type: application/json" \
  -d '{
    "appId": "default",
    "accountId": "uuid-of-account",
    "grantId": "uuid-of-grant",
    "reason": "User contacted support and confirmed legitimate activity"
  }'
```

```json
{ "ok": true, "appealId": "uuid-of-appeal" }
```

### Health check

```bash
curl http://localhost:3000/v1/health
```

```json
{ "status": "ok", "db": "connected", "timestamp": "2027-01-01T00:00:00.000Z" }
```

### Emergency cluster split (write key required)

```bash
curl -X POST http://localhost:3000/v1/clusters/cluster-uuid/split \
  -H "Authorization: Bearer wk_my_write_key" \
  -H "Content-Type: application/json" \
  -d '{ "accountIds": ["account-uuid-1", "account-uuid-2"] }'
```

## Python requests example

```python
import requests

BASE_URL = "http://localhost:3000"
READ_KEY = "rk_my_read_key"
WRITE_KEY = "wk_my_write_key"

def evaluate(external_id: str, email: str) -> dict:
    resp = requests.post(
        f"{BASE_URL}/v1/evaluate",
        headers={"Authorization": f"Bearer {READ_KEY}"},
        json={"appId": "default", "externalId": external_id, "email": email},
        timeout=5,
    )
    resp.raise_for_status()
    return resp.json()

def guard(account_id: str, cost: float) -> dict:
    resp = requests.post(
        f"{BASE_URL}/v1/guard",
        headers={"Authorization": f"Bearer {READ_KEY}"},
        json={"appId": "default", "accountId": account_id, "benefitType": "credits", "cost": cost},
        timeout=5,
    )
    resp.raise_for_status()
    return resp.json()

def record_spend(account_id: str, amount: float) -> dict:
    resp = requests.post(
        f"{BASE_URL}/v1/record-spend",
        headers={"Authorization": f"Bearer {WRITE_KEY}"},
        json={"appId": "default", "accountId": account_id, "benefitType": "credits", "amount": amount},
        timeout=5,
    )
    resp.raise_for_status()
    return resp.json()

# Example flow
decision = evaluate("user_123", "alice@example.com")
print(decision["tier"])  # e.g. "allow"

guard_result = guard(decision["accountId"], cost=10)
if guard_result["allowed"]:
    # ... run your AI call ...
    spend_result = record_spend(decision["accountId"], amount=10)
    print(f"Remaining: {spend_result['remaining']}")
```

## OpenAPI spec

The spec is served at `/openapi.json` (no auth) and written to `packages/server/openapi.json` during build.

```bash
curl http://localhost:3000/openapi.json | python3 -m json.tool | head -20
```

## Error format

All errors use the same envelope:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Request body validation failed",
    "details": [...]
  }
}
```

| HTTP status | code | When |
|-------------|------|------|
| 401 | `UNAUTHORIZED` | Missing or invalid Bearer token |
| 403 | `FORBIDDEN` | Write key required |
| 404 | `NOT_FOUND` | Resource not found |
| 422 | `VALIDATION_ERROR` | Request body failed Zod validation |
| 500 | `INTERNAL_ERROR` | Unexpected server error |
