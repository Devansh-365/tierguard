/**
 * bench/evaluate.mjs
 *
 * Measures evaluate() latency for 2,000 new signups.
 * Runs at concurrency 1 and concurrency 20, prints p50/p95/p99/max and
 * throughput. Expects the fgbench DB to already exist and be migrated
 * (run seed.mjs first, or the DB will be empty: that is fine, evaluate
 * will create accounts).
 *
 * Usage:
 *   node bench/evaluate.mjs
 */

import { createFreemiumGuard } from '../packages/core/dist/index.js'
import { createCreditPolicy } from '../packages/credit-policy/dist/index.js'
import { createPostgresDatabase } from '../packages/db-postgres/dist/index.js'
import { createHasher, resolveConfig } from '../packages/shared/dist/index.js'

const DB_URL = 'postgresql://fg@localhost:54329/fgbench'
const APP_ID = 'bench-eval'
const SIGNUPS = 2_000

function percentile(sorted, p) {
  const idx = Math.ceil((p / 100) * sorted.length) - 1
  return sorted[Math.max(0, idx)]
}

function stats(latencies) {
  const s = [...latencies].sort((a, b) => a - b)
  return {
    p50: percentile(s, 50),
    p95: percentile(s, 95),
    p99: percentile(s, 99),
    max: s[s.length - 1],
    min: s[0],
    mean: Math.round(s.reduce((a, b) => a + b, 0) / s.length),
  }
}

function makeSignup(i, batchLabel) {
  return {
    appId: APP_ID,
    externalId: `eval-${batchLabel}-${i}`,
    email: `eval${batchLabel}${i}@fg.test`,
    ipAddress: `172.16.${i % 254}.1`,
    userAgent: `BenchEval/1.0 (${i % 5})`,
    browserPayload: { deviceCookie: `eval-device-${i % 400}` },
  }
}

async function runBatch(fg, count, concurrency, batchLabel) {
  const latencies = []
  let idx = 0

  async function worker() {
    while (idx < count) {
      const i = idx++
      const t0 = performance.now()
      await fg.evaluate(makeSignup(i, batchLabel))
      latencies.push(Math.round(performance.now() - t0))
    }
  }

  const t0 = Date.now()
  const workers = Array.from({ length: concurrency }, () => worker())
  await Promise.all(workers)
  const elapsed = Date.now() - t0
  const throughput = (count / (elapsed / 1000)).toFixed(1)

  return { latencies, elapsed, throughput }
}

async function main() {
  console.log('=== freemium-guard bench: evaluate ===')
  console.log(`DB: ${DB_URL}`)
  console.log(`New signups per run: ${SIGNUPS}`)

  const db = createPostgresDatabase(DB_URL, { statementTimeoutMs: 0, max: 25 })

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

  // --- Concurrency 1 ---
  console.log(`\n[1/2] concurrency=1  (${SIGNUPS} signups)...`)
  const r1 = await runBatch(fg, SIGNUPS, 1, 'c1')
  const s1 = stats(r1.latencies)
  console.log(`  p50=${s1.p50}ms  p95=${s1.p95}ms  p99=${s1.p99}ms  max=${s1.max}ms`)
  console.log(`  throughput: ${r1.throughput} signups/sec  total: ${r1.elapsed}ms`)

  // --- Concurrency 20 ---
  console.log(`\n[2/2] concurrency=20  (${SIGNUPS} signups)...`)
  const r20 = await runBatch(fg, SIGNUPS, 20, 'c20')
  const s20 = stats(r20.latencies)
  console.log(`  p50=${s20.p50}ms  p95=${s20.p95}ms  p99=${s20.p99}ms  max=${s20.max}ms`)
  console.log(`  throughput: ${r20.throughput} signups/sec  total: ${r20.elapsed}ms`)

  console.log('\n=== RESULTS: evaluate() ===')
  console.log('Metric       | target   | c=1      | c=20')
  console.log('-------------|----------|----------|----------')
  console.log(
    `p50 (ms)     |    <25   | ${String(s1.p50).padStart(8)} | ${String(s20.p50).padStart(8)}`,
  )
  console.log(
    `p95 (ms)     |    <40   | ${String(s1.p95).padStart(8)} | ${String(s20.p95).padStart(8)}`,
  )
  console.log(
    `p99 (ms)     |    <50   | ${String(s1.p99).padStart(8)} | ${String(s20.p99).padStart(8)}`,
  )
  console.log(
    `max (ms)     |     --   | ${String(s1.max).padStart(8)} | ${String(s20.max).padStart(8)}`,
  )
  console.log(
    `throughput   |  >100/s  | ${String(r1.throughput).padStart(8)} | ${String(r20.throughput).padStart(8)}`,
  )

  const p99ok1 = s1.p99 < 50
  const p99ok20 = s20.p99 < 50
  const tpok = parseFloat(r20.throughput) >= 100
  console.log(
    `\nGate check: p99<50ms c=1 ${p99ok1 ? 'PASS' : 'FAIL'}  |  p99<50ms c=20 ${p99ok20 ? 'PASS' : 'FAIL'}  |  throughput>=100/s ${tpok ? 'PASS' : 'FAIL'}`,
  )

  await db.end()
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
