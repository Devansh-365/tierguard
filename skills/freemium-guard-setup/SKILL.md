---
name: freemium-guard-setup
description: "Install and configure freemium-guard to protect your SaaS from free trial abuse, credit farming, multiple accounts, and signup fraud. Runs the init wizard in non-interactive mode, starts in shadow mode (observe only, never blocks), checks the setup with the doctor command, and generates a proof page at /fg-check. Use this skill when you want to add freemium abuse protection, guard AI credits against multi-account exploits, or stop disposable email signups."
---

# freemium-guard-setup

Installs and verifies freemium-guard in a TypeScript project. The library is self-hosted, MIT-licensed, and stores everything in your own Postgres database. It needs no account and no external API key.

## When to use this skill

- "protect my free trial from abuse"
- "stop credit farming / multiple accounts"
- "add freemium-guard to my Next.js app"
- "install freemium guard with Better Auth"
- "guard AI credits against disposable email signups"
- Any task that includes wiring freemium-guard into a new project

## Prerequisites

- Node 18 or later and pnpm or npm
- A Postgres database URL (Postgres 14+). If you do not have one yet, PGlite works for local dev (`npx freemium-guard init --pg-lite` skips the external DB requirement)
- The project must already have an auth library configured (Better Auth, Auth.js, Supabase Auth, Clerk, or plain Express/Hono)

## Step 1: Run the init wizard

For AI agent mode (non-interactive, structured output):

```bash
npx freemium-guard init --yes --json
```

The wizard detects the framework, auth library, and ORM from package.json and config files. It then:

1. Generates a HMAC secret and writes it to `.env.local` as `FREEMIUM_GUARD_SECRET`
2. Writes `freemium-guard.config.ts` at the project root (or inside `src/` if that is the project convention)
3. Runs `fg migrate` to create the `freemium_guard` schema and tables
4. Writes the signup hook into the auth adapter config
5. Writes a proof page at `app/fg-check/page.tsx` (Next.js App Router) or equivalent
6. Sets `mode: 'shadow'` in the config so no real user is blocked yet

If `DATABASE_URL` is already set in the environment, the full flow takes 3 steps. If not, the wizard pauses and asks you to set it, then resumes.

Flags:
- `--yes` skips confirmation prompts (required for agent mode)
- `--json` emits machine-readable progress and result objects
- `--framework next|hono|express` overrides auto-detection
- `--auth better-auth|authjs|supabase|clerk|none` overrides auth detection
- `--pg-lite` uses PGlite for local dev (no external Postgres needed)

## Step 2: Run the doctor

After init completes:

```bash
npx freemium-guard doctor
```

The doctor checks:
- Database connectivity and schema presence
- All expected tables and indexes
- HMAC key set and readable
- Partition health (decisions table)
- Signup hook wired (sends a test evaluation)
- Proof page reachable

A passing doctor run confirms the integration is live in shadow mode.

## Step 3: Check the proof page

Open `/fg-check` in a browser or fetch it:

```bash
curl http://localhost:3000/fg-check
```

The proof page shows the current operating mode, the last evaluation result, and a live connectivity status. A green status means the signup hook fires and decisions are being recorded.

## Step 4: Confirm shadow mode is active

In shadow mode, freemium-guard logs every evaluation but never changes the signup response. This is the default after init. Keep shadow mode on for at least one week before switching to enforce. To check the current mode:

```bash
npx freemium-guard shadow-report --since 1d
```

## Common issues

| Symptom | Fix |
|---|---|
| `migrate` fails with schema error | Check `DATABASE_URL` points to Postgres 14+. PgBouncer users: use the direct (non-pooled) URL for migrations |
| Doctor shows hook not wired | Re-run init with `--auth <name>` to force the correct adapter |
| `FREEMIUM_GUARD_SECRET` missing | Run `npx freemium-guard generate-secret` and add it to `.env.local` |
| Proof page 404 | Confirm the Next.js dev server restarted after init wrote the route |

## Next steps

Once the doctor passes and shadow data is accumulating, run the `freemium-guard-tune-policy` skill to review the shadow report and decide whether to adjust thresholds before switching to enforce mode.
