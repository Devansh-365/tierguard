# freemium-guard: project context for Gemini CLI

freemium-guard is a TypeScript + Postgres library that stops credit farming by linking signups to existing accounts. It runs self-hosted on Postgres 14+ in your database. No external service account or API key needed. MIT-licensed.

## Repo layout

```
packages/shared/      # All TypeScript types, constants, error codes, ports (source of truth)
packages/core/        # Scoring engine, cluster union-find, evaluate(), single-phase default
packages/db-postgres/ # Postgres DatabasePort implementation, raw SQL migrations
packages/credit-policy/ # guard(), spendCheck(), recordSpend(), freeze/clawback
packages/cli/         # npx freemium-guard init|migrate|doctor|shadow-report|...
packages/mcp/         # MCP server: read-only tools + gated write tools
packages/browser-sdk/ # Lightweight client-side fingerprint collector
packages/adapter-*/   # Auth library adapters (Better Auth, Auth.js, Supabase, Clerk)
skills/               # Agent Skills SKILL.md files (one per skill)
agent/                # Gemini CLI and Cursor configs (Claude Code and Codex marketplaces are at the repo root)
apps/docs/            # Fumadocs documentation site
```

## Key commands

```bash
# Install dependencies
pnpm install

# Build all packages (two-step: types first, then implementation)
pnpm build

# Run all tests
pnpm test

# Lint and format (Biome)
pnpm check

# Run the CLI from source
pnpm -F @freemium-guard/cli dev

# Type-check without building
pnpm typecheck
```

## Core API shapes (from packages/shared/src)

**evaluate()** (packages/core): takes `EvaluateInput` with signals and account info, returns `DecisionResponse` with `.decision` (allow | allow_reduced | step_up | hold | deny), `.reasons[]`, `.credits`, `.evaluationDurationMs`.

**guard()** (packages/credit-policy): takes `{ appId, accountId, cost, benefitType }`, returns `GuardResult` with `.allowed`, `.remainingCredits`, `.dailyRemaining`, `.modelTier`, `.reason`.

**recordSpend()** (packages/credit-policy): atomic decrement after a credit-consuming action. Credits can never go negative.

**npx freemium-guard init**: non-interactive with `--yes --json`. Detects framework, auth library, ORM. Sets shadow mode on first install.

## MCP server

The MCP server runs locally against your Postgres instance:

```bash
DATABASE_URL=postgres://... npx -y --package=@freemium-guard/mcp freemium-guard-mcp --scopes read
```

`--scopes` defaults to `read`. Pass `--database-url` instead of the env var if you prefer. `--app-id` picks the app (default `default`).

Read-only tools: `explain_decision`, `list_clusters`, `get_cluster`, `shadow_report`, `get_policy`, `search_accounts`, `integration_check`.

Write tools need a write scope and human confirmation: `propose_policy_change` needs `write:policy`, `approve_appeal` needs `write:appeals`, and `ban_cluster`, `split_cluster`, `adjust_credits` need `write:credits`. Example: `--scopes read,write:credits`.

## Conventions

- All TypeScript types live in `packages/shared/src`. Never duplicate them.
- Tests use PGlite (in-memory Postgres). No external Postgres required for tests.
- Biome handles linting and formatting. Run `pnpm check` before committing.
- No PII in test fixtures. Use the magic test emails: `allow@fg-test.dev`, `hold@fg-test.dev`, `deny@fg-test.dev`.
- Signal values are HMAC-hashed before storage. The library never stores cleartext email, phone, or IP.
- Shadow mode is the default on first install. Never switch to enforce without reviewing the shadow report.

## Skills available

- `freemium-guard-setup`: install and configure from scratch
- `freemium-guard-tune-policy`: read shadow report, propose policy changes (never applies without confirmation)
- `freemium-guard-investigate`: inspect flagged clusters, propose splits or bans (never acts without confirmation)
- `freemium-guard-explain-decision`: translate decision reasons into plain-language support replies
