/**
 * @tierguard/server
 *
 * Optional standalone Hono HTTP API for non-JS backends (Python, Go, Rails, Laravel, PHP).
 *
 * Usage:
 * ```typescript
 * import { createServer } from '@tierguard/server'
 *
 * const app = createServer({
 *   db,
 *   config,
 *   creditPolicy,
 *   apiKeys: { read: ['rk_...'], write: ['wk_...'] },
 * })
 *
 * // With Node.js:
 * import { serve } from '@hono/node-server'
 * serve({ fetch: app.fetch, port: 3000 })
 * ```
 *
 * Or use the binary entry:
 * ```bash
 * DATABASE_URL=postgres://... TIERGUARD_HMAC_SECRET=... TIERGUARD_API_KEYS='{"read":["rk"],"write":["wk"]}' \
 *   npx tierguard-server
 * ```
 */

export { generateOpenApiSpec } from './openapi.js'
export type { ApiKeys, ServerOptions } from './server.js'
export { createServer } from './server.js'

/** Package name constant. */
export const PACKAGE_NAME = '@tierguard/server'
