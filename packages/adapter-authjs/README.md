# @tierguard/adapter-authjs

Auth.js (NextAuth v5) adapter for tierguard. Hooks into the Auth.js lifecycle to run freemium evaluation on sign-in and account creation.

## Quickstart

```ts
import NextAuth from 'next-auth'
import GitHub from 'next-auth/providers/github'
import { createTierguard } from '@tierguard/core'
import { createAuthJsAdapter } from '@tierguard/adapter-authjs'

const tg = createTierguard({ config, db, creditPolicy, hasher })
const adapter = createAuthJsAdapter(tg, { appId: 'my-app' })

// Pass a function so NextAuth hands you the request. The adapter reads the
// browser's device cookie from it; Auth.js callbacks never see the request.
export const { handlers, auth, signIn, signOut } = NextAuth((request) => ({
  providers: [GitHub],
  ...adapter.plugin(request),
}))
```

The `plugin(request)` method returns `{ callbacks, events }` to spread into your NextAuth config. `plugin()` with no request still works, but sends no device clue.

## Device cookie

The device cookie (`tg_device`) is a first-party HttpOnly cookie that groups accounts opened from the same browser. Three or more accounts sharing one cookie score at least `step_up`; five or more score at least `hold`.

Auth.js gives the adapter no response to set a cookie on, so set it when the browser loads your sign-in page. By the time the OAuth provider redirects back to `/api/auth/callback/...`, the browser sends the cookie and `plugin(request)` reads it. That way the first account from a browser is grouped too.

```ts
// middleware.ts
import { readOrMintDeviceCookie } from '@tierguard/adapter-authjs'
import { NextRequest, NextResponse } from 'next/server'

export function middleware(req: NextRequest) {
  const { setCookieHeader } = readOrMintDeviceCookie(req.headers.get('cookie'))
  const res = NextResponse.next()
  if (setCookieHeader) res.headers.append('Set-Cookie', setCookieHeader)
  return res
}

// Your sign-in page, plus the built-in one if you use it.
export const config = { matcher: ['/sign-in', '/api/auth/signin'] }
```

The cookie is `SameSite=Lax`, which browsers send on the provider's redirect back to your site. Providers that return with a cross-site POST (for example Apple's `form_post` mode) arrive without it, so those sign-ins carry no device clue. Email, network and other clues still apply.

## How it works

- **callbacks.signIn** runs before the session is issued. In `enforce` mode a decision of `deny` or `hold` blocks the sign-in by returning `false`. A `step_up` sign-in goes through, and its credits stay pending until the account verifies. In `shadow` mode (default) all sign-ins pass through regardless of the decision.
- **events.createUser** fires after a new user is persisted. It calls `evaluate()` for audit purposes only. It cannot block account creation and always swallows errors.

## Failure modes

- If `evaluate()` throws, `signIn` fails open (returns `true`) so users are never locked out by adapter errors.
- `createUser` always swallows errors; a failed audit never surfaces to the user.

## Provider limits

Auth.js does not expose a raw request body, so the adapter cannot perform webhook-style verification. It relies entirely on the trusted server-side session context. This is appropriate for in-process use; for out-of-process verification use the Supabase or Clerk adapters instead.

Auth.js v5 (next-auth@5) is required. The v4 API is not supported.
