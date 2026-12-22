# AGENTS.md: guide for AI coding agents working in this repo

freemium-guard is a TypeScript + Postgres library that stops credit farming by linking signups to existing accounts through shared signals (card, phone, device, email, OAuth). The repo is a pnpm monorepo with TypeScript strict mode, Vitest tests, and Biome linting.

## Repo layout

```
packages/shared/        # Types, constants, error codes, ports. Start here (source of truth)
packages/core/          # Scoring engine, evaluate(), cluster union-find
packages/db-postgres/   # Postgres DatabasePort implementation, SQL migrations
packages/credit-policy/ # guard(), spendCheck(), recordSpend()
packages/cli/           # npx freemium-guard init|migrate|doctor|...
packages/mcp/           # MCP server
packages/browser-sdk/   # Client-side fingerprint collector
packages/browser-sdk-botd/ # Optional BotD plugin
packages/adapter-*/     # Auth library adapters
packages/queue/         # Async queue (only used when twoPhase: true)
packages/server/        # Optional Hono HTTP API
skills/                 # Agent Skills (SKILL.md per skill)
agent/                  # Gemini and Cursor configs, install guide, manifest validator
.claude-plugin/         # Claude Code marketplace (repo root is the plugin)
.agents/plugins/        # Codex marketplace (repo root is the plugin)
mcp.json                # MCP config for the Codex plugin
apps/docs/              # Fumadocs documentation site
apps/web/               # Landing page with the live farm demo (stateless)
templates/              # Legal and email templates
```

## Build and test

This is a two-step build: shared types must compile before packages that import them.

```bash
# Install
pnpm install

# Build all packages in dependency order
pnpm build

# Test all packages
pnpm test

# Lint and format (Biome; do not use ESLint or Prettier)
pnpm check

# Type-check without building
pnpm typecheck

# Build and test a single package
pnpm -F @freemium-guard/shared build
pnpm -F @freemium-guard/core test
```

## Conventions

**Types**: All shared types, interfaces, and error codes live in `packages/shared/src`. Before adding a type to any other package, check whether it belongs in shared. Duplicating types across packages is not allowed.

**Contracts**: The `DatabasePort` interface, `AuthAdapterContract`, and `SignalSource` interface in `packages/shared/src/ports/` define the boundaries between packages. Adapters implement these interfaces; they do not import from each other.

**Tests**: Tests run against PGlite (in-memory Postgres). No external database is required. Magic test emails for deterministic decisions:
- `allow@fg-test.dev` returns `allow`
- `allow_reduced@fg-test.dev` returns `allow_reduced`
- `hold@fg-test.dev` returns `hold`
- `deny@fg-test.dev` returns `deny`

**PII**: Never put real email addresses, phone numbers, IP addresses, or names in test fixtures. Use the magic test emails and synthetic IDs.

**Biome**: The root `biome.json` controls formatting and linting. Run `pnpm check` before committing. Do not introduce `.eslintrc` or `.prettierrc` files.

**Error handling**: Use `FreemiumGuardError` from `packages/shared/src/errors/` for all library errors. Include an `ErrorCode` from the enum. Never throw plain `Error` objects from library code.

**Shadow mode**: The init wizard sets `mode: 'shadow'` on first install. Never change the mode to `enforce` in generated config or examples without an explicit comment explaining why.

**No PII in logs or audit fields**: Signal values are HMAC-hashed before storage. Tool output from the MCP server must redact PII. See section 5.3 of the plan for the UNTRUSTED_DATA delimiter pattern.

## CLI commands (packages/cli)

```bash
npx freemium-guard init [--yes] [--json] [--framework next|hono|express] [--auth better-auth|authjs|supabase|clerk|none]
npx freemium-guard migrate
npx freemium-guard doctor
npx freemium-guard generate --adapter drizzle|prisma|kysely|sql
npx freemium-guard shadow-report [--since 7d]
npx freemium-guard clusters list [--status flagged|frozen|active]
npx freemium-guard cluster inspect <cluster_id>
npx freemium-guard cluster split <cluster_id> --accounts <id1>,<id2>
npx freemium-guard cluster ban <cluster_id>
npx freemium-guard cluster approve <cluster_id>
npx freemium-guard account inspect <account_id>
npx freemium-guard account override <account_id> --tier allow --reason "..."
npx freemium-guard grants list --account <account_id>
npx freemium-guard grants unfreeze <grant_id>
npx freemium-guard add review-queue   # copy shadcn-style admin component into your app
```

## MCP server (packages/mcp)

Run locally against your database:

```bash
DATABASE_URL=postgres://... npx -y --package=@freemium-guard/mcp freemium-guard-mcp --scopes read
```

`--scopes` defaults to `read`. Pass `--database-url` instead of the env var if you prefer. `--app-id` picks the app (default `default`).

Read-only tools: `explain_decision`, `list_clusters`, `get_cluster`, `shadow_report`, `get_policy`, `search_accounts`, `integration_check`.

Write tools need a write scope and human confirmation: `propose_policy_change` needs `write:policy`, `approve_appeal` needs `write:appeals`, and `ban_cluster`, `split_cluster`, `adjust_credits` need `write:credits`. Example: `--scopes read,write:credits`.

## Agent skills

Install all four skills with:

```bash
npx skills add Devansh-365/freemium-guard
```

Skills:
- `freemium-guard-setup`: install and configure
- `freemium-guard-tune-policy`: read shadow report and propose policy changes
- `freemium-guard-investigate`: inspect clusters and propose splits or bans
- `freemium-guard-explain-decision`: write plain-language support replies from decision data
