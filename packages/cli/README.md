# @freemium-guard/cli

CLI toolchain for freemium-guard. Provides `freemium-guard` and `fg` binaries.

## Installation

```bash
npm install -g @freemium-guard/cli
# or
pnpm add -g @freemium-guard/cli
```

## Quick Start

```bash
fg init          # detect framework, write config, generate HMAC secret
fg migrate       # apply database migrations
fg doctor        # verify everything is wired up
```

## Commands

### `fg init`

Scaffolds freemium-guard into your project.

- Detects framework (Next.js App Router), auth (Better Auth), and ORM (Drizzle / Prisma / Kysely)
- Writes `freemium-guard.config.ts`
- Generates a random HMAC secret into `.env.local` as `FG_HMAC_SECRET` (never printed to stdout)
- Writes the Better Auth plugin wiring to `lib/auth.ts`
- Creates the challenge API route at `app/api/fg/challenge/route.ts`
- Creates the proof page at `app/fg-check/page.tsx`
- Runs `fg doctor` at the end when a database URL is available

```bash
fg init                  # interactive
fg init --yes            # non-interactive, accept all defaults
fg init --json           # machine-readable output
```

### `fg migrate`

Applies the freemium-guard database schema migrations.

```bash
fg migrate --database-url postgres://...
```

### `fg generate`

Prints the SQL or ORM migration file for the current schema.

```bash
fg generate                      # raw SQL
fg generate --adapter drizzle    # Drizzle schema
fg generate --adapter prisma     # Prisma schema
fg generate --adapter kysely     # Kysely types
```

### `fg doctor`

Runs health checks against your environment.

Checks:
- `hmac-key`: `FG_HMAC_SECRET` is present and long enough
- `db-connect`: database connection succeeds
- `schema`: accounts table accessible
- `magic-email`: evaluate test with `fg-doctor@freemium-guard.dev`

```bash
fg doctor
fg doctor --pglite              # use in-process PGlite (no DATABASE_URL needed)
fg doctor --json                # machine-readable output
```

### `fg clusters`

Manage identity clusters.

```bash
fg clusters list                           # list clusters (default: flagged)
fg clusters list --status approved         # filter by status
fg clusters list --limit 50
fg cluster inspect <clusterId>             # inspect a single cluster
fg cluster ban <clusterId>                 # ban a cluster
fg cluster approve <clusterId>             # approve a cluster
fg cluster split <clusterId> --accounts <id1,id2,...>  # split accounts into a new cluster
fg cluster split <clusterId> --accounts <id1,id2,...> --yes  # skip confirmation prompt
```

### `fg account`

Inspect and override individual accounts.

```bash
fg account inspect <externalId>
fg account override <externalId> --tier <allow|allow_reduced|step_up|hold|deny> --reason "reason text"
```

### `fg shadow-report`

Report on shadow-mode evaluations since a given date.

```bash
fg shadow-report --since 2024-01-01
fg shadow-report --since 7d          # last 7 days
fg shadow-report --json
```

### `fg grants`

Inspect and unfreeze grants.

```bash
fg grants list --account <externalId>  # list grants for an account
fg grants unfreeze <grantId>           # unfreeze a frozen grant
```

### `fg sweep`

Run maintenance operations: release due grants, run clawbacks, recheck merges.

```bash
fg sweep
fg sweep --app-id my-app
```

### `fg add`

Add a UI component from the registry (shadcn-style).

```bash
fg add review-queue                     # copy to default destination
fg add review-queue --out-dir ./src/components
fg add review-queue --force             # overwrite existing file
```

Available components:

| Name | Description |
|------|-------------|
| `review-queue` | Queue UI for reviewing flagged clusters |
| `cluster-viewer` | Detail view for a single cluster |
| `credit-ledger` | Credit ledger table for an account |
| `settings-panel` | Settings panel for freemium-guard options |

## Global Options

| Flag | Description |
|------|-------------|
| `--json` | Output machine-readable JSON |
| `--yes` | Accept all prompts non-interactively |
| `--database-url <url>` | Override DATABASE_URL from env |
| `--pglite` | Use in-process PGlite database |
| `--app-id <id>` | Override app ID from config |

## Configuration

After `fg init`, your project will have a `freemium-guard.config.ts`:

```ts
import { defineConfig } from '@freemium-guard/shared'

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

- `FG_HMAC_SECRET` is written to `.env.local` only. It is never printed to stdout or included in JSON output.
- The challenge route uses HMAC-SHA256 to sign proof tokens.
- Keep `.env.local` out of version control (it is in `.gitignore` by default in Next.js projects).
