/**
 * @tierguard/adapter-authjs
 *
 * Auth.js (NextAuth v5) adapter for tierguard.
 *
 * Integrates via callbacks.signIn (can block) and events.createUser (audit only).
 */

import type { TierguardInstance } from '@tierguard/core'
import type {
  AdapterOptions,
  AuthAdapterContract,
  DecisionResponse,
  EvaluateInput,
  SignalSourceContext,
} from '@tierguard/shared'
import { DEVICE_COOKIE_NAME, readDeviceCookie, readOrMintDeviceCookie } from '@tierguard/shared'

export { DEVICE_COOKIE_NAME, readOrMintDeviceCookie }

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
   * Pass the request (NextAuth's lazy init form, `NextAuth((request) => ...)`) so the
   * adapter can read the browser's tg_device cookie and x-tg-fingerprint header. Auth.js
   * callbacks do not receive the request themselves, so without it no device clue is sent.
   *
   * @example
   * ```ts
   * export const { handlers, auth } = NextAuth((request) => ({
   *   ...tgAdapter.plugin(request),
   *   providers: [GitHub],
   * }))
   * ```
   */
  plugin(request?: Request | null): AuthJsPluginResult
}

/**
 * Create an Auth.js (NextAuth v5) adapter for tierguard.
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
 * - In enforce mode deny and hold block the sign-in. step_up signs in, and the
 *   account's credits stay pending until it verifies (OTP or card).
 * - Two-phase mode is not supported in the callback path (single-phase only).
 */
export function createAuthJsAdapter(
  tg: TierguardInstance,
  opts?: AuthJsAdapterOptions,
): AuthJsAdapter {
  const appId = opts?.appId ?? 'default'
  const mode = opts?.mode ?? 'shadow'

  return {
    async evaluate(input: EvaluateInput): Promise<DecisionResponse> {
      return tg.evaluate(input)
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

    plugin(request?: Request | null): AuthJsPluginResult {
      // Read once per request. The cookie itself is set by readOrMintDeviceCookie in
      // middleware on the sign-in page, so it is already present when the OAuth callback lands.
      const deviceCookie = request ? readDeviceCookie(request.headers.get('cookie')) : null
      const fingerprintHash = request?.headers.get('x-tg-fingerprint') ?? null
      const challengeToken = request?.headers.get('x-tg-challenge') ?? null
      const browserPayload: Record<string, unknown> | null =
        deviceCookie != null || fingerprintHash != null
          ? {
              ...(deviceCookie != null ? { deviceCookie } : {}),
              ...(fingerprintHash != null ? { fingerprintHash } : {}),
              ...(challengeToken != null ? { challengeToken } : {}),
            }
          : null

      return {
        callbacks: {
          async signIn({ user, account }: AuthJsSignInParams): Promise<boolean | string> {
            const externalId = user.id ?? user.email ?? 'unknown'
            try {
              const result = await tg.evaluate({
                appId,
                externalId,
                email: user.email ?? null,
                provider: account?.provider ?? null,
                providerSub: account?.providerAccountId ?? null,
                browserPayload,
              })

              // Shadow mode: always allow, decision logged for analysis
              if (mode === 'shadow') return true

              // deny and hold block access in enforce mode. step_up signs in with its
              // credits pending until it verifies.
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
              await tg.evaluate({ appId, externalId: user.id, email: user.email ?? null })
            } catch {
              // Event handlers must not throw; swallow errors silently
            }
          },
        },
      }
    },
  }
}
