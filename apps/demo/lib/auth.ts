import { randomBytes } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { freemiumGuard } from '@freemium-guard/adapter-better-auth'
import { betterAuth } from 'better-auth'
import { getMigrations } from 'better-auth/db/migration'
import { db } from './db'

function requireSecret(envKey: string, envVal: string | undefined): string {
  if (envVal) return envVal
  if (process.env.NODE_ENV === 'production') {
    throw new Error(`${envKey} is required in production. Set it in your environment.`)
  }
  const generated = randomBytes(32).toString('hex')
  // Store it so every route bundle in this process uses the same value. Different
  // HMAC secrets would hash the same email differently and accounts would never link.
  process.env[envKey] = generated
  console.warn(
    `[freemium-guard demo] ${envKey} not set. Using a random value for this process only. ` +
      `Set it in .env.local for consistent sessions across restarts.`,
  )
  return generated
}

// Better Auth database: in-memory SQLite via node:sqlite (Node.js 22.5+), so the demo
// runs with no database setup. Accounts reset on every restart. freemium-guard itself
// stores its data in PGlite (see lib/db.ts).
if (process.env.DATABASE_URL) {
  throw new Error(
    'The demo does not support DATABASE_URL yet. Unset it to run on the built-in in-memory databases.',
  )
}
const betterAuthDb = new DatabaseSync(':memory:')

export const auth = betterAuth({
  baseURL: process.env.BETTER_AUTH_URL ?? 'http://localhost:3000',
  secret: requireSecret('BETTER_AUTH_SECRET', process.env.BETTER_AUTH_SECRET),
  database: betterAuthDb,
  emailAndPassword: {
    enabled: true,
  },
  socialProviders: {
    ...(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET
      ? {
          google: {
            clientId: process.env.GOOGLE_CLIENT_ID,
            clientSecret: process.env.GOOGLE_CLIENT_SECRET,
          },
        }
      : {}),
  },
  plugins: [
    freemiumGuard({
      db,
      config: {
        hmacSecret: requireSecret('FG_HMAC_SECRET', process.env.FG_HMAC_SECRET),
        appId: 'demo',
        mode: 'shadow',
      },
    }),
  ],
})

// The in-memory database starts empty, so create Better Auth's tables once per process.
// Route handlers await this before serving a request.
export const authReady: Promise<void> = getMigrations(auth.options).then((m) => m.runMigrations())

export type Session = typeof auth.$Infer.Session
