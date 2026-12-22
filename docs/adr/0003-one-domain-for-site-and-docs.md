# 0003: Serve the landing page and the docs on one domain

Status: accepted, 2026-12-22

## Context

The docs were deployed on their own address (tierguard-docs.vercel.app) and the landing page was not deployed at all. Visitors landing on the docs address saw a bare docs home page, and the landing page linked out to the docs in a new tab. The owner wants one address: the landing page at `/`, the docs at `/docs`.

ADR 0001 keeps the landing page (`apps/web`) and the docs (`apps/docs`) as separate apps so a docs change cannot break the live demo.

## Decision

Use Next.js multi-zones.

- `apps/web` is the main zone, deployed as the Vercel project `tierguard` at tierguard.vercel.app. Its `next.config.mjs` rewrites `/docs`, `/docs/*`, `/docs-static/*`, `/llms.txt` and `/llms-full.txt` to the docs deployment (`DOCS_ORIGIN`, default https://tierguard-docs.vercel.app). The rewrites are `beforeFiles`: as plain (afterFiles) rewrites, Next 16's segment prefetch requests for docs pages were answered by this app's own router with a 404.
- `apps/docs` stays its own Vercel project (`tierguard-docs`). It sets `assetPrefix: '/docs-static'` so its `/_next` files never collide with the landing page's, serves search at `/docs/api/search`, and redirects its own `/` to the main site (`SITE_URL`).
- Links between the two apps are plain anchors (full page loads), never Next.js client-side links, because the two apps have separate builds.

## Alternatives considered

- **Merge the docs into `apps/web`.** One build and one deploy. Rejected for the reason ADR 0001 gives, plus Fumadocs' global styles would then share a stylesheet scope with the landing page.
- **Vercel Microfrontends.** Built for this, with shared navigation and per-zone deploys. Rejected as more setup than two apps need.
- **Keep two addresses and link between them.** Rejected: the owner asked for one domain.

## Consequences

- Two deploys. A docs change deploys only `tierguard-docs`; the main site picks it up through the rewrite with no redeploy.
- Local development of the combined site runs both apps: docs on port 3001 with `SITE_URL=http://localhost:3000`, web on port 3000 with `DOCS_ORIGIN=http://localhost:3001`.
- The docs are still reachable directly on tierguard-docs.vercel.app/docs. Only its root redirects.
- The live demo now runs on Vercel. It stays stateless (ADR 0001), so it needs no database or secrets, but each call costs about half a second of function time.
