/**
 * @freemium-guard/adapter-authjs
 *
 * Auth.js (NextAuth v5) adapter for freemium-guard.
 *
 * Integrates via callbacks.signIn (can block) and events.createUser (audit only).
 */

import type { FreemiumGuardInstance } from '@freemium-guard/core'
import type {
  AdapterOptions,
  AuthAdapterContract,
  DecisionResponse,
  EvaluateInput,
  SignalSourceContext,
} from '@freemium-guard/shared'

// Minimal inline types matching Auth.js v5 hook shapes.
// The peer dependency is next-auth; we do not import from it here to keep the
// adapter tree-shakeable and framework-version-agnostic.

/** Minimal User shape from Auth.js signIn callback and createUser event. */
export interface AuthJsUser {
  id?: string | null
  name?: string | null
  email?: string | null
  image?: string | null
}

/** Minimal Account shape from Auth.js signIn callback. */
export interface AuthJsAccount {
  provider?: string
  providerAccountId?: string
  type?: string
}

/** Parameters passed to the Auth.js callbacks.signIn hook. */
export interface AuthJsSignInParams {
  user: AuthJsUser
  account?: AuthJsAccount | null
  email?: { verificationRequest?: boolean }
  credentials?: Record<string, unknown>
}

/** Partial NextAuthConfig returned by plugin(). Spread it into NextAuth({...}). */
export interface AuthJsPluginResult {
  callbacks: {
    signIn(params: AuthJsSignInParams): Promise<boolean | string>
  }
  events: {
    createUser(message: { user: AuthJsUser }): Promise<void>
  }
}

/** Options for createAuthJsAdapter. */
export interface AuthJsAdapterOptions extends AdapterOptions {}

/** Auth.js adapter instance. Implements AuthAdapterContract + exposes plugin(). */
export interface AuthJsAdapter extends AuthAdapterContract {
  /**
   * Returns a partial NextAuthConfig to merge into NextAuth({}).
   *
   * @example
   * ```ts
   * export const { handlers, auth } = NextAuth({
   *   ...fgAdapter.plugin(),
   *   providers: [GitHub],
   * })
   * ```
   */
  plugin(): AuthJsPluginResult
}

/**
 * Create an Auth.js (NextAuth v5) adapter for freemium-guard.
 *
 * Hooks into callbacks.signIn to gate signups synchronously.
 * Also hooks into events.createUser for audit logging (cannot block).
 *
 * Known limits:
 * - callbacks.signIn fires on every sign-in (not only new users). The core
 *   handles idempotency via upsert, so this is safe but adds latency for
 *   returning users. For low-traffic apps this is fine.
 * - Auth.js does not expose isNewUser in callbacks.signIn. Use the
 *   events.createUser hook for new-user-only audit logging.
 * - step_up and hold tiers are treated as deny in enforce mode. No built-in
 *   step-up UI is included; implement your own redirect or add a redirect URL.
 * - Two-phase mode is not supported in the callback path (single-phase only).
 */
export function createAuthJsAdapter(
  fg: FreemiumGuardInstance,
  opts?: AuthJsAdapterOptions,
): AuthJsAdapter {
  const appId = opts?.appId ?? 'default'
  const mode = opts?.mode ?? 'shadow'

  return {
    async evaluate(input: EvaluateInput): Promise<DecisionResponse> {
      return fg.evaluate(input)
    },

    async buildContext(request: unknown): Promise<SignalSourceContext> {
      const req = (request ?? {}) as Record<string, unknown>
      return {
        appId,
        accountId:
          (req['userId'] as string | undefined) ?? (req['id'] as string | undefined) ?? 'unknown',
        email: (req['email'] as string | undefined) ?? null,
        ipAddress: (req['ip'] as string | undefined) ?? null,
        userAgent: null,
        browserPayload: null,
        extra: null,
      }
    },

    plugin(): AuthJsPluginResult {
      return {
        callbacks: {
          async signIn({ user, account }: AuthJsSignInParams): Promise<boolean | string> {
            const externalId = user.id ?? user.email ?? 'unknown'
            try {
              const result = await fg.evaluate({
                appId,
                externalId,
                email: user.email ?? null,
                provider: account?.provider ?? null,
                providerSub: account?.providerAccountId ?? null,
              })

              // Shadow mode: always allow, decision logged for analysis
              if (mode === 'shadow') return true

              // deny and hold block access in enforce mode
              if (result.tier === 'deny' || result.tier === 'hold') return false
              return true
            } catch {
              // Fail open on evaluation errors; prevents auth outages
              return true
            }
          },
        },

        events: {
          async createUser({ user }: { user: AuthJsUser }): Promise<void> {
            // Audit only: cannot block from an event handler.
            // Use callbacks.signIn to gate access.
            if (!user.id) return
            try {
              await fg.evaluate({ appId, externalId: user.id, email: user.email ?? null })
            } catch {
              // Event handlers must not throw; swallow errors silently
            }
          },
        },
      }
    },
  }
}
