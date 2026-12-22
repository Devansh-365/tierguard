import type { DatabasePort } from '@freemium-guard/shared'
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { ConfirmationStore } from './confirmation.js'
import { createMcpServer } from './server.js'

export interface McpHandlerOptions {
  /** DatabasePort implementation. */
  db: DatabasePort
  /** Default appId. Default: 'default'. */
  appId?: string
  /**
   * Map a bearer token to a list of scopes.
   * Return null to reject the request with 401.
   * Return [] or ['read'] for read-only access.
   * Valid scopes: 'read', 'write:credits', 'write:appeals', 'write:policy'
   */
  tokenScopes: (token: string) => Promise<string[] | null>
}

/**
 * Returns a web-standard (Request => Promise<Response>) handler for the freemium-guard MCP server.
 * Mount it in your app at e.g. /api/fg/mcp.
 *
 * Authentication: bearer token from the Authorization header is mapped to scopes
 * via the tokenScopes callback. Missing or rejected tokens result in 401.
 *
 * This transport is STATELESS: a fresh MCP session is created per HTTP request.
 * Suitable for serverless environments (Next.js App Router, Cloudflare Workers, etc.).
 *
 * Usage, Next.js App Router:
 *   const handler = createMcpHandler({ db, tokenScopes: (t) => lookupToken(t) })
 *   export const GET = handler
 *   export const POST = handler
 *   export const DELETE = handler
 *
 * Usage, Hono:
 *   const handler = createMcpHandler({ db, tokenScopes })
 *   app.all('/api/fg/mcp', (c) => handler(c.req.raw))
 */
export function createMcpHandler(options: McpHandlerOptions): (req: Request) => Promise<Response> {
  // Create one shared store so tokens issued in one HTTP request can be consumed
  // in a subsequent request (e.g., propose on request 1, confirm on request 2).
  const sharedConfirmationStore = new ConfirmationStore()

  return async (req: Request): Promise<Response> => {
    // Extract bearer token
    const authHeader = req.headers.get('authorization') ?? ''
    const tokenMatch = /^[Bb]earer\s+(.+)$/.exec(authHeader)
    const rawToken = tokenMatch?.[1]?.trim() ?? ''

    const scopes = rawToken ? await options.tokenScopes(rawToken) : null
    if (scopes === null) {
      return new Response(
        JSON.stringify({ error: 'Unauthorized', message: 'Valid bearer token required' }),
        { status: 401, headers: { 'content-type': 'application/json' } },
      )
    }

    const caller = rawToken ? `token:${rawToken.slice(0, 8)}` : 'anonymous'

    // Create a fresh McpServer per request (stateless mode).
    // Pass the shared ConfirmationStore so tokens survive across requests.
    const mcpServer = createMcpServer({
      db: options.db,
      scopes,
      appId: options.appId,
      caller,
      confirmationStore: sharedConfirmationStore,
    })

    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined, // stateless, no session tracking
      enableJsonResponse: true,
    })

    await mcpServer.connect(transport)
    return transport.handleRequest(req)
  }
}
