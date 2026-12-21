# freemium-guard

Stops one person from farming your SaaS free credits with many accounts.

An open-source TypeScript library that runs inside your app and your own Postgres. It links new signups to accounts you already have through shared clues (same card, same phone, same device), scores the risk from 0 to 100 with every reason listed, decides how many free credits the account gets, and checks every spend so credits never go below zero.

Status: in development. Not published yet.

See `docs/architecture.html` for the design.

License: MIT
