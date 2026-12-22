# @tierguard/cli

CLI toolchain for tierguard. Provides `tierguard` and `tg` binaries.

## Installation

```bash
npm install -g @tierguard/cli
# or
pnpm add -g @tierguard/cli
```

## Quick Start

```bash
tg init          # detect framework, write config, generate HMAC secret
tg migrate       # apply database migrations
tg doctor        # verify everything is wired up
```

## Commands

### `tg init`

Scaffolds tierguard into your project.

- Detects framework (Next.js App Router), auth (Better Auth), and ORM (Drizzle / Prisma / Kysely)
- Writes `tierguard.config.ts`
- Generates a random HMAC secret into `.env.local` as `TIERGUARD_HMAC_SECRET` (never printed to stdout)
- Writes the Better Auth plugin wiring to `lib/auth.ts`
- Creates the challenge API route at `app/api/tg/challenge/route.ts`
- Creates the proof page at `app/tg-check/page.tsx`
- Runs `tg doctor` at the end when a database URL is available

```bash
tg init                  # interactive
tg init --yes            # non-interactive, accept all defaults
tg init --json           # machine-readable output
```

### `tg migrate`

Applies the tierguard database schema migrations.

```bash
tg migrate --database-url postgres://...
```

### `tg generate`

Prints the SQL or ORM migration file for the current schema.

```bash
tg generate                      # raw SQL
tg generate --adapter drizzle    # Drizzle schema
tg generate --adapter prisma     # Prisma schema
tg generate --adapter kysely     # Kysely types
```

### `tg doctor`

Runs health checks against your environment.

Checks:
- `hmac-key`: `TIERGUARD_HMAC_SECRET` is present and long enough
- `db-connect`: database connection succeeds
- `schema`: accounts table accessible
- `magic-email`: evaluate test with `tg-doctor@tierguard.dev`

```bash
tg doctor
tg doctor --pglite              # use in-process PGlite (no DATABASE_URL needed)
tg doctor --json                # machine-readable output
```

### `tg clusters`

Manage identity clusters.

```bash
tg clusters list                           # list clusters (default: flagged)
tg clusters list --status approved         # filter by status
tg clusters list --limit 50
tg cluster inspect <clusterId>             # inspect a single cluster
tg cluster ban <clusterId>                 # ban a cluster
tg cluster approve <clusterId>             # approve a cluster
tg cluster split <clusterId> --accounts <id1,id2,...>  # split accounts into a new cluster
tg cluster split <clusterId> --accounts <id1,id2,...> --yes  # skip confirmation prompt
```

### `tg account`

Inspect and override individual accounts.

```bash
tg account inspect <externalId>
tg account override <externalId> --tier <allow|allow_reduced|step_up|hold|deny> --reason "reason text"
```

### `tg shadow-report`

Report on shadow-mode evaluations since a given date.

```bash
tg shadow-report --since 2024-01-01
tg shadow-report --since 7d          # last 7 days
tg shadow-report --json
```

### `tg grants`

Inspect and unfreeze grants.

```bash
tg grants list --account <externalId>  # list grants for an account
tg grants unfreeze <grantId>           # unfreeze a frozen grant
```

### `tg sweep`

Run maintenance operations: release due grants, run clawbacks, recheck merges.

```bash
tg sweep
tg sweep --app-id my-app
```

### `tg add`

Add a UI component from the registry (shadcn-style).

```bash
tg add review-queue                     # copy to default destination
tg add review-queue --out-dir ./src/components
tg add review-queue --force             # overwrite existing file
```

Available components:

| Name | Description |
|------|-------------|
| `review-queue` | Queue UI for reviewing flagged clusters |
| `cluster-viewer` | Detail view for a single cluster |
| `credit-ledger` | Credit ledger table for an account |
| `settings-panel` | Settings panel for tierguard options |

## Global Options

| Flag | Description |
|------|-------------|
| `--json` | Output machine-readable JSON |
| `--yes` | Accept all prompts non-interactively |
| `--database-url <url>` | Override DATABASE_URL from env |
| `--pglite` | Use in-process PGlite database |
| `--app-id <id>` | Override app ID from config |

## Configuration

After `tg init`, your project will have a `tierguard.config.ts`:

```ts
import { defineConfig } from '@tierguard/shared'

export default defineConfig({
  appId: 'my-app',
  mode: 'shadow',           // 'shadow' | 'enforce'
  creditPolicy: {
    freeCredits: 100,
    refillPeriodDays: 30,
    refillAmount: 100,
    maxCredits: 100,
  },
})
```

## Security

- `TIERGUARD_HMAC_SECRET` is written to `.env.local` only. It is never printed to stdout or included in JSON output.
- The challenge route uses HMAC-SHA256 to sign proof tokens.
- Keep `.env.local` out of version control (it is in `.gitignore` by default in Next.js projects).
