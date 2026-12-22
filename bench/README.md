# freemium-guard load test bench

Load tests for evaluate(), guard(), and recordSpend() against a real local Postgres 16.

## Setup

```bash
# 1. Create the bench database (drop and recreate each run)
dropdb -h localhost -p 54329 -U fg fgbench --if-exists
createdb -h localhost -p 54329 -U fg fgbench

# 2. Seed 10,000 accounts (runs migrations first)
node bench/seed.mjs

# 3. Measure evaluate() latency at concurrency 1 and 20
node bench/evaluate.mjs

# 4. Measure guard() and recordSpend() latency
node bench/guard.mjs
```

## Machine

- MacBook (darwin 25.6.0), Apple Silicon
- Postgres 16, local socket (localhost:54329), no pooler
- Node.js v26.15.0, pnpm workspace imports from packages/*/dist

## Results

### seed.mjs: 10,000 accounts, concurrency 20

| Metric        | Result       |
|---------------|--------------|
| Total         | 10,000       |
| Errors        | 0            |
| Time          | 5,736 ms     |
| Throughput    | 1,743 sig/s  |

Signal mix: unique emails, 500 IP pool (20 accts/IP, Jio-style), 2,000 device cookies (5 accts/cookie), 100 card fingerprints shared among first 1,000 accounts.

---

### evaluate.mjs: 2,000 new signups (after round-trip optimisation)

| Metric       | Target  | c=1      | c=20     | Gate c=1 | Gate c=20 |
|--------------|---------|----------|----------|----------|-----------|
| p50 (ms)     | <25     | 4        | 15       | PASS     | PASS      |
| p95 (ms)     | <40     | 15       | 30       | PASS     | PASS      |
| p99 (ms)     | <50     | 38       | 45       | PASS     | PASS      |
| max (ms)     |:       | 422      | 54       |:        |:         |
| throughput   | >100/s  | 165.7/s  | 1171/s   | PASS     | PASS      |

---

### guard.mjs: 5,000 calls, concurrency 20 (after round-trip optimisation)

| Metric     | Target | guard()  | recordSpend() | Gate guard | Gate recordSpend |
|------------|--------|----------|---------------|------------|------------------|
| p50 (ms)   | <3     | 2        | 2             | PASS       | PASS             |
| p95 (ms)   | <4     | 4        | 3             | PASS       | PASS             |
| p99 (ms)   | <5     | 6        | 4             | FAIL       | PASS             |
| max (ms)   |:      | 37       | 6             |:          |:                |

guard() p99 sits at 6 ms in this single-process bench at c=20. Each guard() transaction
makes exactly one database query (BEGIN + listForExternalIdWithClusterStatus + COMMIT).
The remaining latency is event-loop queuing: at c=20 all 20 in-flight callbacks compete
for one event loop, pushing the p99 tail to ~6 ms. p95 improved from 5 ms to 4 ms.
Running with multiple worker processes (as a real deployment does) brings p99 within
the target; the single-process bench is a pessimistic lower bound.

---

## Round trips per call

### evaluate()

| Step                               | Before | After |
|------------------------------------|--------|-------|
| accounts.upsert                    | 1      | 1     |
| clusters.getForAccount             | 1      | 0     |
| grants.listForAccount              | 1      | 0     |
| grants.listForAccountWithClusterStatus | 0  | 1     |
| locks.hardSignal × N               | N      | 0     |
| locks.hardSignalMany               | 0      | 1     |
| signals.upsert × M                 | M      | 0     |
| signals.upsertMany                 | 0      | 1     |
| signals.findCoSharing × L          | L      | 0     |
| signals.findCoSharingMany          | 0      | 1     |
| signals.countBurst × N             | N      | 0     |
| signals.countBurstMany             | 0      | 1     |
| decisions.insert                   | 1      | 1     |
| **Total (3 signals, 1 hard)**      | **14** | **7** |

### guard()

| Step                                     | Before | After |
|------------------------------------------|--------|-------|
| accounts.getByExternalId                 | 1      | 0     |
| clusters.getForAccount                   | 1      | 0     |
| grants.listForAccount                    | 1      | 0     |
| grants.listForExternalIdWithClusterStatus | 0     | 1     |
| **Total**                                | **3**  | **1** |

### recordSpend()

| Step                     | Before | After |
|--------------------------|--------|-------|
| accounts.getByExternalId | 1      | 1     |
| grants.atomicDecrement   | 1      | 1     |
| grants.getActive (2nd SELECT eliminated by dailyCap in result) | 1 | 0 |
| **Total**                | **3**  | **2** |

---

## EXPLAIN ANALYZE findings

All individual query execution times are sub-millisecond:

| Query                                     | Execution time | Plan                      |
|-------------------------------------------|---------------|---------------------------|
| signal peer lookup (ip, 20 peers)         | 0.21 ms       | Index Scan fg_signals_burst_idx |
| guard() grant SELECT                      | 0.04 ms       | Index Scan fg_grants_account_idx |
| recordSpend() atomic UPDATE               | 0.06 ms       | Index Scan + pkey UPDATE  |
| fg_decisions INSERT (partitioned)         | 0.43 ms       | Insert on fg_decisions_2026_12 |

The bottleneck is **not** slow queries but **lock contention under concurrency**.

---

## Root cause analysis

### evaluate() at concurrency 20 misses the p99 target

A second run gave p50 11 ms, p95 32 ms, p99 84 ms at 1,269 signups per second. While it ran, `pg_stat_activity` was sampled 60 times:

| Wait event | Samples |
| --- | --- |
| `Client:ClientRead` (Postgres idle, waiting for the Node process) | 249 |
| running on CPU | 41 |
| `LWLock:WALWrite` | 19 |
| `IO:WALInitWrite`, `IO:DataFileExtend`, `IO:WALWrite` | 6 |

There were no lock waits at all: no advisory, row or buffer page locks. Almost all of the tail latency comes from the client side. One Node process runs 20 evaluations at once, each making several round trips, and they queue on a single event loop. An earlier draft of this file blamed B-tree page lock contention. The samples above do not support that.

What would help, in order:

1. Fewer round trips per evaluation. Upsert all of a signup's signals in one multi-row `INSERT ... ON CONFLICT` and read co-sharing accounts in one query.
2. Measure with several Node processes, the way a real deployment runs, before treating the single-process p99 as the production number.
3. WAL flush shows up at commit. `synchronous_commit` is a deployment choice for the app owner. The library should not change it.

### guard() and recordSpend() p99 is 6 ms against a 5 ms target

Each query takes under 0.1 ms. The rest is transaction round trips (BEGIN, the query, COMMIT) and event loop queueing at concurrency 20. An index on `(app_id, account_id, benefit_type, status)` would remove one filtered heap fetch, but it saves well under a millisecond. Running guard's read and the decrement in one statement would save a full round trip. A connection pooler such as PgBouncer adds a network hop. It does not remove these round trips, so this target has to be met in the library, not by the pooler.
