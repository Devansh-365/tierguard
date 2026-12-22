import type { BetterAuthClientPlugin } from 'better-auth'

/**
 * Minimal BetterFetch plugin shape (matches @better-fetch/fetch BetterFetchPlugin).
 * We duplicate the required fields here to avoid importing @better-fetch/fetch directly
 * (it is a transitive dep of better-auth, not a direct dep of this adapter).
 */
interface FgBetterFetchPlugin {
  id: string
  name: string
  init?: (
    url: string,
    options?: Record<string, unknown>,
  ) => Promise<{ url: string; options?: Record<string, unknown> }>
}

/** Payload shape from @freemium-guard/browser-sdk's getSignupPayload(). */
export interface FgSignupPayload {
  fingerprintHash?: string | null
  challengeToken?: string | null
  components?: Record<string, unknown>
}

export interface FreemiumGuardClientOptions {
  /**
   * Optional function that returns the browser SDK payload.
   * Wire this up to `getSignupPayload` from @freemium-guard/browser-sdk.
   *
   * Example:
   * ```ts
   * import { getSignupPayload } from '@freemium-guard/browser-sdk'
   * freemiumGuardClient({ getPayload: getSignupPayload })
   * ```
   *
   * When omitted, the client plugin is a no-op (no headers are added).
   */
  getPayload?: () => Promise<FgSignupPayload | null>
}

/**
 * Better Auth client plugin for freemium-guard (WP7).
 *
 * Intercepts sign-up fetch calls and injects browser SDK fingerprint
 * and challenge token headers so the server plugin can read them.
 *
 * Usage:
 * ```ts
 * import { createAuthClient } from 'better-auth/client'
 * import { freemiumGuardClient } from '@freemium-guard/adapter-better-auth'
 * import { getSignupPayload } from '@freemium-guard/browser-sdk'
 *
 * export const authClient = createAuthClient({
 *   plugins: [freemiumGuardClient({ getPayload: getSignupPayload })],
 * })
 * ```
 */
export function freemiumGuardClient(
  clientOptions?: FreemiumGuardClientOptions,
): BetterAuthClientPlugin {
  const getPayload = clientOptions?.getPayload

  const fgFetchPlugin: FgBetterFetchPlugin = {
    id: 'freemium-guard-headers',
    name: 'Freemium Guard Headers',

    async init(url: string, opts?: Record<string, unknown>) {
      // Only add headers on sign-up and social-callback paths
      const path = url
      if (!path.includes('/sign-up') && !path.includes('/callback/')) {
        return { url, options: opts }
      }

      if (getPayload == null) return { url, options: opts }

      let payload: FgSignupPayload | null = null
      try {
        payload = await getPayload()
      } catch {
        // Payload collection failure must never break sign-up
        return { url, options: opts }
      }

      if (payload == null) return { url, options: opts }

      const extraHeaders: Record<string, string> = {}
      if (payload.fingerprintHash) {
        extraHeaders['x-fg-fingerprint'] = payload.fingerprintHash
      }
      if (payload.challengeToken) {
        extraHeaders['x-fg-challenge'] = payload.challengeToken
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
    id: 'freemiumGuardClient',
    // Cast through unknown: our plugin satisfies the runtime contract but
    // @better-fetch/fetch is a transitive dep not declared in this package.
    fetchPlugins: [fgFetchPlugin] as unknown as BetterAuthClientPlugin['fetchPlugins'],
  }
}
