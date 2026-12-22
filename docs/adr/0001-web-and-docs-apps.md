# 0001: A landing page app and a docs app, with a stateless live demo

Status: accepted, 2026-12-22

## Context

`apps/demo` started as a test app for the Better Auth plugin, with real sign-up, sign-in and decision pages. It turned into the public landing page, with the demo as one section, but kept the old name and the old wiring. It also kept the demo's state (accounts, scores) in server memory between clicks, which breaks on serverless hosts where two clicks can reach two different instances.

## Decision

1. Rename `apps/demo` to `apps/web`. It is the marketing landing page, and the live farm demo is one section of it.
2. Keep the docs in their own app, `apps/docs` (Fumadocs). The two deploy separately.
3. Make the demo stateless. The browser sends how many steps to run (1 to 3) and its device fingerprint. `POST /api/demo/run` creates a fresh in-memory PGlite database, replays the steps with the real engine, returns the result and closes the database. The browser keeps only the step count, in `sessionStorage`.
4. Remove Better Auth from `apps/web`. The landing page has no accounts. The browser SDK skips the challenge token (`challengeEndpoint: null`) because nothing verifies it here.

## Alternatives considered

- **Merge the landing page into the docs app.** One deploy, one design. Rejected: the docs app would have to run the engine and a database for the demo, and a docs-only change could break it.
- **Three apps (web, demo, docs).** Rejected: more moving parts than a project this size needs.
- **Keep the demo stateful and add a hosted database.** Rejected: an external service to provision and pay for, plus demo data to clean up, for a demo that replays in about half a second.

## Consequences

- The landing page is static. The only server code is one function that needs no environment variables, secrets or database.
- Each click costs about 0.5 s of server time to start PGlite and replay up to three steps. Memory is released after each request.
- Results are deterministic for a given fingerprint, so the demo can be screenshot-tested.
- A runnable sign-up integration for developers is no longer in this app. If one is needed, add it under `examples/` rather than in the landing page.

## Update, 22 December 2026

The demo moved to its own page, `/demo`, and became a farm simulator. The visitor builds up to six sign-ups and picks how each one hides (inbox, browser, network, phone, card). The endpoint is now `POST /api/demo/farm`. It takes that list of sign-ups and the device fingerprint, and it is still stateless: every request replays the whole list on a fresh in-memory database. The browser keeps the list in `sessionStorage`. The demo runs in enforce mode so the visitor sees credits frozen, not only scored.
