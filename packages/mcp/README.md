# @freemium-guard/mcp

Self-hosted MCP server for AI agents to investigate freemium-guard decisions, clusters, and credit grants. This is the **operational MCP**: it has full DatabasePort access. The docs MCP is a separate codebase with no database access.

## Tools

### Read-only (always available)

| Tool | Description |
|---|---|
| `explain_decision` | Signals, score, reasons, cluster, and credit policy for a decision |
| `list_clusters` | Account clusters by status and recency |
| `get_cluster` | Full cluster detail: metadata, member count, timeline |
| `shadow_report` | Decisions that would have been blocked in a time window |
| `get_policy` | Current credit policy configuration |
| `search_accounts` | Look up an account by externalId (PII redacted) |
| `integration_check` | Verify DB connectivity and schema availability |

### Write tools (require scope + confirmation)

| Tool | Required scope | Destructive | Key arguments |
|---|---|---|---|
| `propose_policy_change` | `write:policy` | No | `proposed` (object of config key/value pairs), `rationale` (string), `appId` (optional) |
| `approve_appeal` | `write:appeals` | No | `appealId` |
| `ban_cluster` | `write:credits` | Yes | `clusterId` |
| `split_cluster` | `write:credits` | Yes | `clusterId`, `accountIds` |
| `adjust_credits` | `write:credits` | No | `accountId`, `amount`, `benefitType` |

Write tools use a two-call flow. The first call returns a summary and a `confirmationToken`. The second call with the same arguments plus the token executes the action. Tokens are single-use and expire in 5 minutes.

## Security

- User-controlled strings (reasons, rationale, appeal text) are wrapped in `[UNTRUSTED_DATA: ...]` delimiters before appearing in any response or log.
- Email addresses in user-controlled fields are redacted to `<email:redacted>`.
- Hash values are truncated to 8 hex chars for correlation without reversal.
- Every tool call is written to the `fg_mcp_audit` table with the tool name, scope, caller identity, and an input hash.

## Transports

### stdio (local dev)

```bash
npx @freemium-guard/mcp \
  --database-url postgres://user:pass@localhost:5432/mydb \
  --scopes read

# With write access:
npx @freemium-guard/mcp \
  --database-url postgres://user:pass@localhost:5432/mydb \
  --scopes read,write:credits,write:appeals,write:policy
```

### Streamable HTTP (mount in your app)

```ts
import { createMcpHandler } from '@freemium-guard/mcp'
import { db } from './db.js' // your DatabasePort

const mcpHandler = createMcpHandler({
  db,
  appId: 'default',
  tokenScopes: async (token) => {
    const session = await verifyToken(token)
    if (!session) return null
    return session.scopes // e.g. ['read', 'write:credits']
  },
})
```

## Client config snippets

### Claude Code (project `.mcp.json`)

```json
{
  "mcpServers": {
    "freemium-guard": {
      "command": "npx",
      "args": [
        "@freemium-guard/mcp",
        "--database-url",
        "postgres://user:pass@localhost:5432/mydb",
        "--scopes",
        "read"
      ]
    }
  }
}
```

### Claude Desktop (`claude_desktop_config.json`)

```json
{
  "mcpServers": {
    "freemium-guard": {
      "command": "npx",
      "args": [
        "-y",
        "@freemium-guard/mcp",
        "--database-url",
        "postgres://user:pass@localhost:5432/mydb",
        "--scopes",
        "read"
      ]
    }
  }
}
```

### Codex CLI (`.codex/config.json`)

```json
{
  "mcp_servers": [
    {
      "name": "freemium-guard",
      "command": "npx @freemium-guard/mcp --database-url $DATABASE_URL --scopes read",
      "transport": "stdio"
    }
  ]
}
```

### Cursor (`.cursor/mcp.json`)

```json
{
  "mcpServers": {
    "freemium-guard": {
      "command": "npx",
      "args": [
        "@freemium-guard/mcp",
        "--database-url",
        "${env:DATABASE_URL}",
        "--scopes",
        "read"
      ]
    }
  }
}
```

### Grok API / other HTTP clients

Mount the handler at a route and call it with a bearer token:

```ts
// Next.js App Router: app/api/fg/mcp/route.ts
import { createMcpHandler } from '@freemium-guard/mcp'
import { db } from '@/lib/db'

const handler = createMcpHandler({
  db,
  tokenScopes: async (token) => {
    const result = await lookupApiToken(token)
    return result?.scopes ?? null
  },
})

export const GET = handler
export const POST = handler
export const DELETE = handler
```

## Contract gaps (v0.0.1)

The following features require new methods in `DatabasePort` that are not in v0.0.1:

| Gap | Required method | Affects |
|---|---|---|
| `shadow_report` data | `tx.decisions.listByMode(appId, mode, since, until, limit)` | `shadow_report` returns a gap notice |
| Cluster member list | `tx.clusters.listMembers(clusterId)` | `get_cluster` returns metadata only |
| Email hash search | `tx.accounts.listByEmailHash(appId, hash)` | `search_accounts` only supports externalId |

Add these to `packages/shared/src/ports/database.ts` and implement them in `packages/db-postgres` to unlock full functionality.
