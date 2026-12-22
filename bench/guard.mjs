/**
 * bench/guard.mjs
 *
 * Measures guard() and recordSpend() latency for 5,000 calls across
 * the existing seeded accounts (from seed.mjs).
 *
 * Usage:
 *   node bench/seed.mjs   # first time
 *   node bench/guard.mjs
 */

import { guard, recordSpend } from '../packages/credit-policy/dist/index.js'
import { createPostgresDatabase } from '../packages/db-postgres/dist/index.js'

const DB_URL = 'postgresql://fg@localhost:54329/fgbench'
const APP_ID = 'bench'
const CALLS = 5_000
const CONCURRENCY = 20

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
    mean: Math.round(s.reduce((a, b) => a + b, 0) / s.length),
  }
}

async function runGuard(db, count, concurrency) {
  const latencies = []
  let idx = 0

  async function worker() {
    while (idx < count) {
      const i = idx++
      const externalId = `bench-user-${String(i % 10_000).padStart(6, '0')}`
      const t0 = performance.now()
      await guard({ db, appId: APP_ID, externalId, benefitType: 'credits', cost: 1 })
      latencies.push(Math.round(performance.now() - t0))
    }
  }

  const t0 = Date.now()
  const workers = Array.from({ length: concurrency }, () => worker())
  await Promise.all(workers)
  const elapsed = Date.now() - t0

  return { latencies, elapsed, throughput: (count / (elapsed / 1000)).toFixed(1) }
}

async function runRecordSpend(db, count, concurrency) {
  const latencies = []
  let idx = 0

  async function worker() {
    while (idx < count) {
      const i = idx++
      const externalId = `bench-user-${String(i % 10_000).padStart(6, '0')}`
      const t0 = performance.now()
      await recordSpend({ db, appId: APP_ID, externalId, benefitType: 'credits', amount: 1 })
      latencies.push(Math.round(performance.now() - t0))
    }
  }

  const t0 = Date.now()
  const workers = Array.from({ length: concurrency }, () => worker())
  await Promise.all(workers)
  const elapsed = Date.now() - t0

  return { latencies, elapsed, throughput: (count / (elapsed / 1000)).toFixed(1) }
}

async function main() {
  console.log('=== freemium-guard bench: guard + recordSpend ===')
  console.log(`DB: ${DB_URL}`)
  console.log(`Calls: ${CALLS} each, concurrency: ${CONCURRENCY}`)

  const db = createPostgresDatabase(DB_URL, { statementTimeoutMs: 0, max: CONCURRENCY + 2 })

  console.log('\n[1/2] guard()...')
  const gr = await runGuard(db, CALLS, CONCURRENCY)
  const gs = stats(gr.latencies)
  console.log(
    `  p50=${gs.p50}ms  p95=${gs.p95}ms  p99=${gs.p99}ms  max=${gs.max}ms  throughput=${gr.throughput}/s`,
  )

  console.log('\n[2/2] recordSpend()...')
  const rr = await runRecordSpend(db, CALLS, CONCURRENCY)
  const rs = stats(rr.latencies)
  console.log(
    `  p50=${rs.p50}ms  p95=${rs.p95}ms  p99=${rs.p99}ms  max=${rs.max}ms  throughput=${rr.throughput}/s`,
  )

  console.log('\n=== RESULTS: guard() + recordSpend() ===')
  console.log('Metric       | target   | guard()  | recordSpend()')
  console.log('-------------|----------|----------|---------------')
  console.log(
    `p50 (ms)     |    <3    | ${String(gs.p50).padStart(8)} | ${String(rs.p50).padStart(13)}`,
  )
  console.log(
    `p95 (ms)     |    <4    | ${String(gs.p95).padStart(8)} | ${String(rs.p95).padStart(13)}`,
  )
  console.log(
    `p99 (ms)     |    <5    | ${String(gs.p99).padStart(8)} | ${String(rs.p99).padStart(13)}`,
  )
  console.log(
    `max (ms)     |     --   | ${String(gs.max).padStart(8)} | ${String(rs.max).padStart(13)}`,
  )

  const guardOk = gs.p99 < 5
  const spendOk = rs.p99 < 5
  console.log(
    `\nGate check: guard p99<5ms ${guardOk ? 'PASS' : 'FAIL'}  |  recordSpend p99<5ms ${spendOk ? 'PASS' : 'FAIL'}`,
  )

  await db.end()
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
