# @freemium-guard/adapter-authjs

Auth.js (NextAuth v5) adapter for freemium-guard. Hooks into the Auth.js lifecycle to run freemium evaluation on sign-in and account creation.

## Quickstart

```ts
import NextAuth from 'next-auth'
import GitHub from 'next-auth/providers/github'
import { createFreemiumGuard } from '@freemium-guard/core'
import { createAuthJsAdapter } from '@freemium-guard/adapter-authjs'

const fg = createFreemiumGuard({ config, db, creditPolicy, hasher })
const adapter = createAuthJsAdapter(fg, { appId: 'my-app' })

export const { handlers, auth, signIn, signOut } = NextAuth({
  providers: [GitHub],
  ...adapter.plugin(),
})
```

The `plugin()` method returns `{ callbacks, events }` to spread into your NextAuth config.

## How it works

- **callbacks.signIn** runs before the session is issued. In `enforce` mode a decision of `deny` or `hold` blocks the sign-in by returning `false`. In `shadow` mode (default) all sign-ins pass through regardless of the decision.
- **events.createUser** fires after a new user is persisted. It calls `evaluate()` for audit purposes only. It cannot block account creation and always swallows errors.

## Failure modes

- If `evaluate()` throws, `signIn` fails open (returns `true`) so users are never locked out by adapter errors.
- `createUser` always swallows errors; a failed audit never surfaces to the user.

## Provider limits

Auth.js does not expose a raw request body, so the adapter cannot perform webhook-style verification. It relies entirely on the trusted server-side session context. This is appropriate for in-process use; for out-of-process verification use the Supabase or Clerk adapters instead.

Auth.js v5 (next-auth@5) is required. The v4 API is not supported.
