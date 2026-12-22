#!/usr/bin/env node
/**
 * freemium-guard-mcp CLI entry point.
 *
 * Usage:
 *   npx @freemium-guard/mcp --database-url postgres://... --scopes read
 *   npx @freemium-guard/mcp --database-url postgres://... --scopes read,write:credits
 *
 * Flags:
 *   --database-url   Postgres connection string (required unless DATABASE_URL env var is set)
 *   --scopes         Comma-separated list of active scopes (default: 'read')
 *                    Valid: read, write:appeals, write:policy, write:credits
 */
import { parseArgs } from 'node:util'
import { createPostgresDatabase } from '@freemium-guard/db-postgres'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { createMcpServer } from './server.js'

const { values } = parseArgs({
  options: {
    'database-url': { type: 'string' },
    scopes: { type: 'string', default: 'read' },
    'app-id': { type: 'string' },
  },
  allowPositionals: false,
  strict: false,
})

const databaseUrl = (values['database-url'] as string | undefined) ?? process.env.DATABASE_URL

if (!databaseUrl) {
  process.stderr.write('Error: --database-url or DATABASE_URL environment variable is required\n')
  process.exit(1)
}

const scopes = ((values.scopes as string | undefined) ?? 'read')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean)

const appId = (values['app-id'] as string | undefined) ?? 'default'

const db = createPostgresDatabase(databaseUrl)
const server = createMcpServer({ db, scopes, appId, caller: 'stdio' })
const transport = new StdioServerTransport()

server.connect(transport).then(() => {
  process.stderr.write(`freemium-guard MCP listening on stdio (scopes: ${scopes.join(', ')})\n`)
})
