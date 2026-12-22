/**
 * @freemium-guard/mcp
 *
 * Self-hosted MCP server for AI agents to investigate freemium-guard decisions.
 *
 * Two entry points:
 *
 * 1. Library: mount as a route in your app:
 *      import { createMcpHandler } from '@freemium-guard/mcp'
 *      app.all('/api/fg/mcp', createMcpHandler({ db, tokenScopes }))
 *
 * 2. CLI: stdio for local dev:
 *      npx @freemium-guard/mcp --database-url postgres://... --scopes read
 *
 * This package is the OPERATIONAL MCP only.
 * It has full DatabasePort access. The docs MCP is a separate codebase
 * with no database access (see apps/docs).
 */

export type { McpHandlerOptions } from './handler.js'
export { createMcpHandler } from './handler.js'
export type { McpServerOptions } from './server.js'
export { createMcpServer } from './server.js'
