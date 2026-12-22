# freemium-guard

Stops one person from farming your SaaS free credits with many accounts.

freemium-guard is an open-source TypeScript library that runs inside your app and stores everything in your own Postgres. When someone signs up, it checks whether they share anything with accounts you already have, gives the signup a score from 0 to 100 with every reason listed, and decides how many free credits that account gets.

Status: in development. Nothing is published to npm yet.

## How it works

1. **It links accounts through shared clues.** Strong clues join two accounts into one group: the same card, phone number, Google account or email (with Gmail dots and plus tags removed). Weak clues, like a shared IP address or device, only add points. A whole office on one Wi-Fi network will not be merged into a single person.
2. **It scores and decides.** A low score gets the full free credits. Higher scores get fewer credits, a phone or card check first, a hold for review, or no credits at all. Each decision keeps the reasons behind it, so you can explain it to a user who writes in.
3. **It checks every spend.** `guard()` runs before an expensive call and `recordSpend()` after it. The balance can't go below zero, even with 100 requests landing at once.
4. **It cleans up farms it finds late.** If a card check a week later shows that five accounts are one person, the oldest account keeps its credits and the unused credits of the other four are frozen. They are taken back after 48 hours unless the user appeals. Credits already spent are never charged back.

It starts in watch-only mode, so it logs what it would have done without changing anything for your users. Switch to enforcing once the logs look right to you.

## Packages

| Package | What it does |
| --- | --- |
| `@freemium-guard/core` | Links accounts, scores signups, issues verification tickets |
| `@freemium-guard/credit-policy` | Credit rules per score band, `guard()`, `recordSpend()`, freezes and appeals |
| `@freemium-guard/db-postgres` | Postgres storage and migrations (PGlite for tests) |
| `@freemium-guard/browser-sdk` | Small browser script that collects device clues on the sign up page |
| `@freemium-guard/browser-sdk-botd` | Optional bot check, loaded only when needed |
| `@freemium-guard/queue` | Background jobs for late checks and cleanup |
| `@freemium-guard/adapter-better-auth` | Better Auth plugin |
| `@freemium-guard/adapter-authjs` | Auth.js (NextAuth v5) integration |
| `@freemium-guard/adapter-supabase` | Supabase Auth hook |
| `@freemium-guard/adapter-clerk` | Clerk webhook handler |
| `@freemium-guard/adapter-express` | Express and Fastify middleware |
| `@freemium-guard/adapter-stripe` | Card checks through Stripe |
| `@freemium-guard/adapter-razorpay` | Card checks through Razorpay |
| `@freemium-guard/adapter-otp` | Phone checks through Twilio, MSG91 or your own SMS provider |
| `@freemium-guard/server` | HTTP API for apps not written in TypeScript |
| `@freemium-guard/cli` | `fg` command: setup, migrations, review queue, admin screens |
| `@freemium-guard/mcp` | MCP server so Claude Code, Codex or Cursor can look up farms and decisions |
| `@freemium-guard/shared` | Types, config and test helpers used by the other packages |

The design, with diagrams, is in `docs/architecture.html`.

## License

MIT
