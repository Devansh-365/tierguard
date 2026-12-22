/**
 * @freemium-guard/adapter-better-auth
 *
 * Better Auth server and client plugins for freemium-guard.
 *
 * Quick start (3 steps):
 *
 * 1. Add the server plugin:
 * ```ts
 * // auth.ts
 * import { betterAuth } from 'better-auth'
 * import { freemiumGuard } from '@freemium-guard/adapter-better-auth'
 * import { db } from './db'  // your DatabasePort implementation
 *
 * export const auth = betterAuth({
 *   plugins: [freemiumGuard({ db })],
 * })
 * ```
 *
 * 2. Add the client plugin:
 * ```ts
 * // auth-client.ts
 * import { createAuthClient } from 'better-auth/client'
 * import { freemiumGuardClient } from '@freemium-guard/adapter-better-auth'
 *
 * export const authClient = createAuthClient({
 *   plugins: [freemiumGuardClient()],
 * })
 * ```
 *
 * 3. Start your app. Signups are evaluated in shadow mode (never blocked).
 *
 * To switch to enforce mode, set mode: 'enforce' and deploy.
 */

export type { FgSignupPayload, FreemiumGuardClientOptions } from './client-plugin.js'
export { freemiumGuardClient } from './client-plugin.js'
export type { FreemiumGuardPluginOptions } from './server-plugin.js'
export { createBetterAuthAdapter, DEVICE_COOKIE_NAME, freemiumGuard } from './server-plugin.js'
