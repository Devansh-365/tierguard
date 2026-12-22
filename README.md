<p align="center">
  <img src="docs/assets/banner.png" alt="tierguard: find the one person behind your free accounts. Plugs into the sign-up you already run. The first account keeps its free credits and the copies lose theirs. Sign-up: Better Auth, Auth.js, Supabase, Clerk, Express, Fastify. Card checks: Stripe, Razorpay. Agents: Claude Code, Codex, Cursor, Gemini CLI." width="100%">
</p>

<h3 align="center">Stop paying for the same person's free tier four times.</h3>

<p align="center">
  tierguard spots one person signing up again and again for your free credits.<br>
  The first account keeps its credits. The copies get theirs frozen, and every decision says why.<br>
  <sub>Open-source TypeScript. Runs inside your app and keeps its data in your own Postgres.</sub>
</p>

<p align="center">
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-strict-141413?style=flat-square">
  <img alt="Your own Postgres" src="https://img.shields.io/badge/data-your%20own%20Postgres-1f7a45?style=flat-square">
  <img alt="Starts in shadow mode" src="https://img.shields.io/badge/starts%20in-shadow%20mode-6b6c6a?style=flat-square">
  <img alt="Not on npm yet" src="https://img.shields.io/badge/npm-not%20published%20yet-d6345a?style=flat-square">
  <img alt="MIT license" src="https://img.shields.io/badge/license-MIT-141413?style=flat-square">
</p>

## The problem

If your product gives away free credits, some people will come back for more. They sign up as `maya.okafor+2@gmail.com`, then `m.a.y.a.okafor@gmail.com`, then with a second Google login. Every account gets the full free tier. When those credits pay for AI calls, every copy costs you real money, and the person behind them has no reason to ever pay.

The usual fixes hit the wrong people. Blocking by IP address locks out a whole college hostel, or an office behind one router. Asking for a card at sign-up loses honest sign-ups along with the farmers. Paid fraud APIs send your users' data to someone else's servers and bill you for every check.

tierguard links accounts only on clues that really belong to one person: the same card, Google login, phone number or inbox. Weaker clues, like a shared network or device, add points to a score but never merge two people on their own.

## What happens when someone farms you

| They do this | tierguard does this |
|---|---|
| Sign up again as `maya.okafor+2@gmail.com` or `m.a.y.a.okafor@gmail.com` | Strips the +tag and the Gmail dots, sees the same inbox and links the accounts at sign-up |
| Make a new account with the same Google or GitHub login | Links the accounts on the login's account ID |
| Add the same card a week later | Links every account that used it. The oldest keeps its credits. The others have their unused credits frozen and lose them after 48 hours unless they appeal |
| Verify the same phone number | Links the accounts once the OTP check passes |
| Use a fresh inbox on the same laptop and Wi-Fi | Adds points without linking. With the default rules that means half the credits, released after 24 hours |
| Sign up from a shared office or college network | Adds a few points. A shared IP address never links two people by itself |
| Script a burst of sign-ups or drive a headless browser | Adds points for the burst. The optional bot check flags automated browsers |
| Fire 100 spend requests at once to overdraw | `guard()` checks the balance inside one database transaction, so it never goes below zero |
| Write in to say they were flagged by mistake | Every decision is stored with its score and reasons, so you can answer with facts |

## How a sign-up is scored

Each sign-up gets a score from 0 to 100 and lands in one of five bands. The amounts below are the defaults, and you can change every one of them.

| Score | Band | Free credits (default grant: 1,000) |
|---|---|---|
| 0 to 39 | Allow | All 1,000, straight away |
| 40 to 59 | Allow, reduced | 500, released after 24 hours, at most 250 a day |
| 60 to 79 | Step up | 1,000, released after a phone or card check |
| 80 to 89 | Hold | 1,000, released when you approve it in the review queue |
| 90 to 100 | Deny | None |

Strong clues put accounts in the same group: card, Google or GitHub login, phone, inbox. Weak clues only raise the score: device, network, browser, sign-up bursts. Clues combine, so the points do not simply add up.

When a strong clue shows up late (say a card check a week after sign-up), the oldest account in the group keeps what it has. The others have their unused credits frozen, including credits still waiting to be released. Credits already spent are never charged back.

## Try the demo

The demo is a single page that runs the real engine on your machine against an in-memory database. You play someone farming free credits in three clicks and watch the score, the band and the credits change as you go.

```bash
pnpm install
pnpm build
pnpm --filter @tierguard/web dev   # then open http://localhost:3000
```

## Add it to your app

> [!NOTE]
> tierguard is not on npm yet. The steps below are what installing it will look like once it is published. Until then, build the packages from this repo and link them into your app.

**Let your AI agent do it.** Paste this into Claude Code, Codex, Cursor or Gemini CLI from your app's folder:

```text
Set up tierguard in this app by following skills/tierguard-setup/SKILL.md from the tierguard repo
```

**Or do it by hand.** With Better Auth, it takes three steps.

**1. Install the plugin**

```bash
pnpm add @tierguard/adapter-better-auth
```

**2. Run the setup wizard.** It creates the tables, generates the secret used to hash every clue and writes it to `.env.local`.

```bash
npx tierguard init
```

**3. Add the plugin to your auth config**

```ts
// lib/auth.ts
import { betterAuth } from 'better-auth'
import { tierguard } from '@tierguard/adapter-better-auth'
import { db } from './db'

export const auth = betterAuth({
  plugins: [
    tierguard({
      db,
      config: {
        hmacSecret: process.env.TIERGUARD_HMAC_SECRET!,
        appId: 'my-app',
        mode: 'shadow', // score and record every sign-up, block nothing yet
      },
    }),
  ],
})
```

Every sign-up is now scored and recorded. To protect a paid action, wrap it in two calls:

```ts
import { guard, recordSpend } from '@tierguard/credit-policy'

// Before the expensive call
const check = await guard({ db, appId: 'my-app', externalId: user.id, benefitType: 'credits', cost: 1 })
if (!check.allowed) return new Response('Out of credits', { status: 402 })

const output = await runModel(prompt)

// After it succeeds
await recordSpend({ db, appId: 'my-app', externalId: user.id, benefitType: 'credits', amount: 1 })
```

Using something other than Better Auth? There is a quickstart for each:
[Auth.js](https://tierguard.vercel.app/docs/quickstart/authjs) ·
[Supabase Auth](https://tierguard.vercel.app/docs/quickstart/supabase) ·
[Clerk](https://tierguard.vercel.app/docs/quickstart/clerk) ·
[Express and Fastify](https://tierguard.vercel.app/docs/quickstart/express) ·
[any language over HTTP](https://tierguard.vercel.app/docs/quickstart/http-api)

### Not on TypeScript? Run the HTTP API

Python, Go, Rails and Laravel apps call tierguard over HTTP. One click deploys the server with its own Postgres:

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/Devansh-365/tierguard)
[![Deploy to DigitalOcean](https://www.deploytodo.com/do-btn-blue.svg)](https://cloud.digitalocean.com/apps/new?repo=https://github.com/Devansh-365/tierguard/tree/main)

Or on any machine with Docker: copy `.env.example` to `.env`, fill in the secrets and run `docker compose up -d`. Details in the [HTTP API guide](https://tierguard.vercel.app/docs/quickstart/http-api).

## Start in shadow mode

You don't have to trust a fraud score on day one. In shadow mode tierguard scores and records every sign-up but changes nothing for your users. After a week, ask it what it would have done:

```bash
npx tierguard shadow-report
```

The report lists who would have been held or denied and which groups of accounts it found. When those look right, change `mode` to `'enforce'`.

## Good to know

- **Your data stays with you.** Everything lives in your Postgres. There is no hosted service to sign up for.
- **No raw personal data in the database.** Emails, IP addresses and card fingerprints are stored as keyed hashes, never as plain text.
- **Sign-ups keep working if it breaks.** If scoring errors or times out, the sign-up goes through by default. Set `failureMode: 'closed'` if you would rather block.
- **The browser script asks first.** It collects nothing until you call it with `consent: true`.
- **Decisions can be explained.** Every decision keeps its reasons, so you can tell a user why they were held. See [privacy](https://tierguard.vercel.app/docs/privacy).
- **It's quick.** On a laptop with local Postgres and 20 requests at once, scoring a sign-up took 15 ms at the median and `guard()` took 2 ms. Full numbers are in [bench/README.md](bench/README.md).

## Works with

| Area | Supported |
|---|---|
| Sign-up and auth | Better Auth, Auth.js (NextAuth v5), Supabase Auth, Clerk, Express and Fastify, and any language through the HTTP API |
| Card checks | Stripe, Razorpay |
| Phone checks | Twilio, MSG91, or your own SMS provider |
| Bot check | Optional, loaded only when needed |
| AI agents | Claude Code, Codex, Cursor and Gemini CLI, through the MCP server and skills |

## For AI agents

The MCP server lets your coding agent answer questions about your own data: "why was this account held?", "show me the groups frozen this week", "what would shadow mode have blocked?". Actions that change something, like approving an appeal, banning a group or adjusting credits, need a second confirming call before they run. Setup is in [the MCP guide](https://tierguard.vercel.app/docs/mcp-setup).

Four agent skills cover setup, looking into a flagged group, explaining a decision and tuning the credit rules. They live in [`skills/`](skills).

To review flagged accounts inside your own admin, `tg add review-queue` copies a ready-made React review queue into your app.

## Packages

| Package | What it does |
| --- | --- |
| `@tierguard/core` | Links accounts, scores sign-ups, issues verification tickets |
| `@tierguard/credit-policy` | Credit rules per score band, `guard()`, `recordSpend()`, freezes and appeals |
| `@tierguard/db-postgres` | Postgres storage and migrations (PGlite for tests and the demo) |
| `@tierguard/browser-sdk` | Small browser script that collects device clues on the sign-up page |
| `@tierguard/browser-sdk-botd` | Optional bot check, loaded only when needed |
| `@tierguard/queue` | Background jobs for late checks and cleanup |
| `@tierguard/adapter-better-auth` | Better Auth plugin |
| `@tierguard/adapter-authjs` | Auth.js (NextAuth v5) integration |
| `@tierguard/adapter-supabase` | Supabase Auth hook |
| `@tierguard/adapter-clerk` | Clerk webhook handler |
| `@tierguard/adapter-express` | Express and Fastify middleware |
| `@tierguard/adapter-stripe` | Card checks through Stripe |
| `@tierguard/adapter-razorpay` | Card checks through Razorpay |
| `@tierguard/adapter-otp` | Phone checks through Twilio, MSG91 or your own SMS provider |
| `@tierguard/server` | HTTP API for apps not written in TypeScript |
| `@tierguard/cli` | `tg` command: setup, migrations, shadow report, review queue, admin actions |
| `@tierguard/mcp` | MCP server so coding agents can look up groups and decisions |
| `@tierguard/shared` | Types, config and test helpers used by the other packages |

## Development

```bash
pnpm install
pnpm build        # build every package
pnpm test         # unit tests, using PGlite in memory
pnpm typecheck
pnpm lint         # Biome
```

The integration tests need a real Postgres:

```bash
DATABASE_URL=postgres://user:pass@localhost:5432/tgtest pnpm --filter @tierguard/integration-tests test
```

The design, with diagrams, is in [docs/architecture.html](docs/architecture.html). Decisions and their trade-offs are in [docs/adr](docs/adr). Full docs: [tierguard-docs.vercel.app](https://tierguard.vercel.app/docs).

## License

[MIT](LICENSE), by Devansh Tiwari.

<p align="center">
  <sub>Hit a decision you can't explain? Open an issue with its decision ID and the reasons it shows.</sub>
</p>
