/**
 * @freemium-guard/server
 *
 * Optional standalone Hono HTTP API for non-JS backends (Python, Go, Rails, Laravel, PHP).
 *
 * Usage:
 * ```typescript
 * import { createServer } from '@freemium-guard/server'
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
 * DATABASE_URL=postgres://... FG_HMAC_SECRET=... FG_API_KEYS='{"read":["rk"],"write":["wk"]}' \
 *   npx freemium-guard-server
 * ```
 */

export { generateOpenApiSpec } from './openapi.js'
export type { ApiKeys, ServerOptions } from './server.js'
export { createServer } from './server.js'

/** Package name constant. */
export const PACKAGE_NAME = '@freemium-guard/server'
