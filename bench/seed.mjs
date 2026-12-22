/**
 * bench/seed.mjs
 *
 * Seeds 10,000 synthetic accounts via evaluate() against a real Postgres DB.
 * Signal mix: unique emails, shared Jio-like IP pools (20 accts/IP),
 * shared device cookies (5 accts/device), card-fingerprint farms (10 accts/card).
 *
 * Usage:
 *   createdb -h localhost -p 54329 -U fg fgbench
 *   node bench/seed.mjs
 */

import { createFreemiumGuard } from '../packages/core/dist/index.js'
import { createCreditPolicy } from '../packages/credit-policy/dist/index.js'
import { createPostgresDatabase, migrate } from '../packages/db-postgres/dist/index.js'
import { createHasher, resolveConfig } from '../packages/shared/dist/index.js'

const DB_URL = 'postgresql://fg@localhost:54329/fgbench'
const APP_ID = 'bench'
const TOTAL = 10_000
const CONCURRENCY = 20

// Pools for realistic signal sharing
const IP_POOL_SIZE = 500 // 10K accounts / 500 IPs = 20 accts per IP (Jio-style)
const DEVICE_POOL_SIZE = 2_000 // 10K / 2000 = 5 accts per device cookie
const CARD_POOL_SIZE = 100 // 100 card fingerprints shared among first 1000 accounts

function padded(n, len = 6) {
  return String(n).padStart(len, '0')
}

function makeSignup(i) {
  const ipIndex = i % IP_POOL_SIZE
  const deviceIndex = i % DEVICE_POOL_SIZE
  // Only first 1000 accounts share card fingerprints (10 per card)
  const cardIndex = i < 1000 ? Math.floor(i / 10) : null

  return {
    appId: APP_ID,
    externalId: `bench-user-${padded(i)}`,
    email: `user${padded(i)}@fg.test`,
    ipAddress: `10.${Math.floor(ipIndex / 254)}.${ipIndex % 254}.1`,
    userAgent: `Mozilla/5.0 BenchBot/${i % 20}`, // 20 UA variants
    browserPayload: {
      deviceCookie: `device-${padded(deviceIndex, 7)}`,
      ...(cardIndex !== null ? { fingerprint: `card-${padded(cardIndex, 5)}` } : {}),
    },
  }
}

async function runConcurrent(tasks, concurrency) {
  let idx = 0
  let completed = 0
  const errors = []

  async function worker() {
    while (idx < tasks.length) {
      const i = idx++
      try {
        await tasks[i]()
        completed++
        if (completed % 1000 === 0) {
          process.stdout.write(`  seeded ${completed}/${tasks.length}\n`)
        }
      } catch (err) {
        errors.push({ i, err })
      }
    }
  }

  const workers = Array.from({ length: concurrency }, () => worker())
  await Promise.all(workers)

  if (errors.length > 0) {
    console.error(`\n${errors.length} errors during seeding`)
    for (const { i, err } of errors.slice(0, 5)) {
      console.error(`  account ${i}: ${err.message}`)
    }
  }
  return errors
}

async function main() {
  console.log('=== freemium-guard bench: seed ===')
  console.log(`DB: ${DB_URL}`)
  console.log(`Accounts: ${TOTAL}, concurrency: ${CONCURRENCY}`)

  console.log('\n[1/3] Running migrations...')
  await migrate(DB_URL)
  console.log('  migrations done')

  const db = createPostgresDatabase(DB_URL, { statementTimeoutMs: 0, max: CONCURRENCY + 2 })

  const config = resolveConfig({
    appId: APP_ID,
    hmacSecret: 'a'.repeat(64),
    mode: 'enforce',
    twoPhase: false,
    scoring: { burstRateLimit: 10000, burstWindowSeconds: 3600, clusterCap: 500 },
    creditPolicy: { defaultGrantAmount: 1000, clawbackHours: 48, failureMode: 'open' },
  })

  const creditPolicy = createCreditPolicy(config.creditPolicy)
  const hasher = createHasher('a'.repeat(64))
  const fg = createFreemiumGuard({ config, db, creditPolicy, hasher })

  console.log('\n[2/3] Seeding accounts...')
  const t0 = Date.now()

  const tasks = Array.from({ length: TOTAL }, (_, i) => () => fg.evaluate(makeSignup(i)))
  const errors = await runConcurrent(tasks, CONCURRENCY)

  const elapsed = Date.now() - t0
  const throughput = (TOTAL / (elapsed / 1000)).toFixed(1)

  console.log(`\n[3/3] Done.`)
  console.log(`  Total: ${TOTAL} accounts`)
  console.log(`  Errors: ${errors.length}`)
  console.log(`  Time: ${elapsed}ms`)
  console.log(`  Throughput: ${throughput} signups/sec`)

  await db.end()
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
