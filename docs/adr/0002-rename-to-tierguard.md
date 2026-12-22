# 0002: Rename freemium-guard to tierguard

Status: accepted, 2026-12-22

## Context

The project was called freemium-guard. The owner wanted a one-word name that still says, on first hearing, that it protects a free tier from abuse. Candidates were checked against npm on 2026-12-22. `tierguard` was free both as a package name and as an npm scope.

Nothing has been published to npm, so no user depends on the old names.

## Decision

Rename everything, with no compatibility layer:

| Old | New |
| --- | --- |
| `@freemium-guard/*` packages | `@tierguard/*` |
| `freemiumGuard()`, `createFreemiumGuard`, `FreemiumGuard*` types | `tierguard()`, `createTierguard`, `Tierguard*` |
| Postgres schema `freemium_guard` | `tierguard` |
| Database tables and indexes `fg_*` | `tg_*` |
| Environment variables `FG_*`, `FREEMIUM_GUARD_*` | `TIERGUARD_*` |
| Config file `freemium-guard.config.ts` | `tierguard.config.ts` |
| Challenge token prefix `fgch_v1` | `tgch_v1` |
| HTTP headers `x-fg-*`, routes `/fg/*` | `x-tg-*`, `/tg/*` |
| CLI binaries `freemium-guard`, `fg` | `tierguard`, `tg` |
| Agent skills `freemium-guard-*` | `tierguard-*` |
| MCP server name `freemium-guard` | `tierguard` |

The word "freemium" stays wherever it describes the market ("freemium SaaS").

## Alternatives considered

- **Keep the old names as aliases.** Rejected: nothing is published, so aliases would only add code to maintain.
- **`TG_*` for environment variables.** Rejected: environment variables share one namespace per process, and `TG_` is widely used for Telegram bot settings. `TIERGUARD_*` cannot collide.
- **`tierguard_*` for tables.** Rejected as long and noisy in SQL. Tables live inside the user's own database, where `tg_` is clear enough next to their own tables.

## Consequences

- Anyone running a local build must recreate the database tables (the migrations now create `tg_*`).
- Environment files must rename `FG_HMAC_SECRET` to `TIERGUARD_HMAC_SECRET`, and likewise for the other `FG_*` settings.
- The GitHub repository is renamed. GitHub redirects the old URL.
