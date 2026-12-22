import type { BetterAuthClientPlugin } from 'better-auth'

/**
 * Minimal BetterFetch plugin shape (matches @better-fetch/fetch BetterFetchPlugin).
 * We duplicate the required fields here to avoid importing @better-fetch/fetch directly
 * (it is a transitive dep of better-auth, not a direct dep of this adapter).
 */
interface TgBetterFetchPlugin {
  id: string
  name: string
  init?: (
    url: string,
    options?: Record<string, unknown>,
  ) => Promise<{ url: string; options?: Record<string, unknown> }>
}

/** Payload shape from @tierguard/browser-sdk's getSignupPayload(). */
export interface TgSignupPayload {
  fingerprintHash?: string | null
  challengeToken?: string | null
  components?: Record<string, unknown>
}

export interface TierguardClientOptions {
  /**
   * Optional function that returns the browser SDK payload.
   * Wire this up to `getSignupPayload` from @tierguard/browser-sdk.
   *
   * Example:
   * ```ts
   * import { getSignupPayload } from '@tierguard/browser-sdk'
   * tierguardClient({ getPayload: getSignupPayload })
   * ```
   *
   * When omitted, the client plugin is a no-op (no headers are added).
   */
  getPayload?: () => Promise<TgSignupPayload | null>
}

/**
 * Better Auth client plugin for tierguard (WP7).
 *
 * Intercepts sign-up fetch calls and injects browser SDK fingerprint
 * and challenge token headers so the server plugin can read them.
 *
 * Usage:
 * ```ts
 * import { createAuthClient } from 'better-auth/client'
 * import { tierguardClient } from '@tierguard/adapter-better-auth'
 * import { getSignupPayload } from '@tierguard/browser-sdk'
 *
 * export const authClient = createAuthClient({
 *   plugins: [tierguardClient({ getPayload: getSignupPayload })],
 * })
 * ```
 */
export function tierguardClient(clientOptions?: TierguardClientOptions): BetterAuthClientPlugin {
  const getPayload = clientOptions?.getPayload

  const tgFetchPlugin: TgBetterFetchPlugin = {
    id: 'tierguard-headers',
    name: 'Tierguard Headers',

    async init(url: string, opts?: Record<string, unknown>) {
      // Only add headers on sign-up and social-callback paths
      const path = url
      if (!path.includes('/sign-up') && !path.includes('/callback/')) {
        return { url, options: opts }
      }

      if (getPayload == null) return { url, options: opts }

      let payload: TgSignupPayload | null = null
      try {
        payload = await getPayload()
      } catch {
        // Payload collection failure must never break sign-up
        return { url, options: opts }
      }

      if (payload == null) return { url, options: opts }

      const extraHeaders: Record<string, string> = {}
      if (payload.fingerprintHash) {
        extraHeaders['x-tg-fingerprint'] = payload.fingerprintHash
      }
      if (payload.challengeToken) {
        extraHeaders['x-tg-challenge'] = payload.challengeToken
      }

      const existing = (opts as { headers?: unknown } | undefined)?.headers
      let merged: Record<string, string> = { ...extraHeaders }
      if (existing instanceof Headers) {
        existing.forEach((v, k) => {
          merged[k] = v
        })
      } else if (existing && typeof existing === 'object') {
        merged = { ...merged, ...(existing as Record<string, string>) }
      }

      return {
        url,
        options: { ...opts, headers: merged },
      }
    },
  }

  return {
    id: 'tierguardClient',
    // Cast through unknown: our plugin satisfies the runtime contract but
    // @better-fetch/fetch is a transitive dep not declared in this package.
    fetchPlugins: [tgFetchPlugin] as unknown as BetterAuthClientPlugin['fetchPlugins'],
  }
}
