/**
 * @tierguard/adapter-better-auth
 *
 * Better Auth server and client plugins for tierguard.
 *
 * Quick start (3 steps):
 *
 * 1. Add the server plugin:
 * ```ts
 * // auth.ts
 * import { betterAuth } from 'better-auth'
 * import { tierguard } from '@tierguard/adapter-better-auth'
 * import { db } from './db'  // your DatabasePort implementation
 *
 * export const auth = betterAuth({
 *   plugins: [tierguard({ db })],
 * })
 * ```
 *
 * 2. Add the client plugin:
 * ```ts
 * // auth-client.ts
 * import { createAuthClient } from 'better-auth/client'
 * import { tierguardClient } from '@tierguard/adapter-better-auth'
 *
 * export const authClient = createAuthClient({
 *   plugins: [tierguardClient()],
 * })
 * ```
 *
 * 3. Start your app. Signups are evaluated in shadow mode (never blocked).
 *
 * To switch to enforce mode, set mode: 'enforce' and deploy.
 */

export type { TgSignupPayload, TierguardClientOptions } from './client-plugin.js'
export { tierguardClient } from './client-plugin.js'
export type { TierguardPluginOptions } from './server-plugin.js'
export { createBetterAuthAdapter, DEVICE_COOKIE_NAME, tierguard } from './server-plugin.js'
