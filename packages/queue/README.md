# @freemium-guard/queue

Async job queue for freemium-guard. Only needed when `twoPhase: true`.

The default implementation uses Postgres `FOR UPDATE SKIP LOCKED` via `DatabasePort` (no extra infrastructure). Adapters for Vercel Queues, BullMQ, and Inngest accept user-provided clients with no additional dependencies.

## When to use this package

By default, freemium-guard evaluates signups synchronously in a single phase. This package is only needed when you opt into two-phase evaluation:

```ts
import { defineConfig } from '@freemium-guard/shared'

export default defineConfig({
  hmacSecret: process.env.FG_HMAC_SECRET!,
  twoPhase: true, // enables async enrichment
})
```

With `twoPhase: true`, Phase 1 runs synchronously (hard signals only, fast path) and enqueues an async job. Phase 2 runs in this queue worker: soft signals, full scoring, decision revision, webhook notification.

## Default Postgres queue

```ts
import { PostgresQueue } from '@freemium-guard/queue'
import { createDb } from '@freemium-guard/db-postgres'

const db = createDb(process.env.DATABASE_URL!)

const queue = new PostgresQueue({
  db,
  appId: 'default',
  config: { pollIntervalMs: 5000, batchSize: 10, maxAttempts: 3 },
  handlers: {
    enrich_signals: async (job) => {
      await runPhase2(job.payload) // injected from @freemium-guard/core
    },
  },
})

// Long-lived process (Node.js server, background worker):
queue.start()

// Or serverless / cron (no long-lived timer):
await queue.runOnce()
```

### QueuePort interface

```ts
interface QueuePort {
  enqueue(data: EnqueueJobData): Promise<AsyncJob>
  start(): void // begin poll loop (long-lived process)
  stop(): Promise<void> // graceful stop, waits for in-flight jobs
  drain(): Promise<void> // process all pending, then stop
  runOnce(): Promise<number> // one poll cycle, no timers (serverless/cron)
}
```

### Constructor options

| Option                  | Type           | Default     | Description                                                |
| ----------------------- | -------------- | ----------- | ---------------------------------------------------------- |
| `db`                    | `DatabasePort` | required    | Database port instance                                     |
| `handlers`              | `HandlerMap`   | required    | Job type to async handler map                              |
| `config.pollIntervalMs` | `number`       | `5000`      | Poll interval in ms                                        |
| `config.batchSize`      | `number`       | `10`        | Jobs per poll cycle                                        |
| `config.maxAttempts`    | `number`       | `3`         | Max retries before dead letter                             |
| `appId`                 | `string`       | `undefined` | Filter: only dequeue jobs for this app                     |
| `backoffBase`           | `number`       | `1000`      | Base delay (ms) for exponential backoff. Set `0` in tests. |

### Retry and dead letter

Failed jobs are retried with exponential backoff and 10% jitter:

- Attempt 1 fails: retry after ~1s
- Attempt 2 fails: retry after ~2s
- Attempt 3 fails (maxAttempts=3): job moves to `dead` status

Dead jobs have `status: 'dead'` in `fg_async_jobs`. Inspect them with the CLI:

```sh
fg jobs --status dead
```

### Graceful shutdown

`stop()` waits for all in-flight handlers to settle before returning. Use it in your process `SIGTERM` handler:

```ts
process.on('SIGTERM', async () => {
  await queue.stop()
  process.exit(0)
})
```

### Serverless / cron

`runOnce()` runs one dequeue cycle without setting any timers. Use it in a Vercel Cron route, a Next.js API route called on a schedule, or any environment where long-lived processes are unavailable:

```ts
// app/api/cron/queue/route.ts
export const GET = async () => {
  const processed = await queue.runOnce()
  return Response.json({ processed })
}
```

## Adapters

### Vercel Queues

```ts
import { VercelQueueAdapter } from '@freemium-guard/queue'
import { QueueClient } from '@vercel/functions'

const adapter = new VercelQueueAdapter({
  client: new QueueClient(),
  queueUrl: process.env.FREEMIUM_GUARD_QUEUE_URL!,
})

// Enqueue from your auth handler:
await adapter.enqueue({ appId: 'default', jobType: 'enrich_signals', payload: { accountId } })

// Receive handler (app/api/queue/route.ts):
export const POST = adapter.createHandler({
  enrich_signals: async (job) => {
    await runPhase2(job.payload)
  },
})
```

### BullMQ

```ts
import { BullMQAdapter } from '@freemium-guard/queue'
import { Queue, Worker } from 'bullmq'

const q = new Queue('freemium-guard', { connection: redis })
const adapter = new BullMQAdapter({ queue: q })

await adapter.enqueue({ appId: 'default', jobType: 'enrich_signals', payload: { accountId } })

new Worker(
  'freemium-guard',
  async (job) => {
    if (job.name === 'enrich_signals') {
      await runPhase2(job.data.payload)
    }
  },
  { connection: redis },
)
```

### Inngest

```ts
import { InngestAdapter } from '@freemium-guard/queue'
import { Inngest } from 'inngest'

const inngest = new Inngest({ id: 'my-app' })
const adapter = new InngestAdapter({ client: inngest })

await adapter.enqueue({ appId: 'default', jobType: 'enrich_signals', payload: { accountId } })

export const enrichSignals = inngest.createFunction(
  { id: 'fg-enrich-signals' },
  { event: adapter.eventName('enrich_signals') },
  async ({ event }) => {
    await runPhase2(event.data.payload)
  },
)
```

## Handler injection

The queue package does not import `@freemium-guard/core`. The `runPhase2` function is always injected by the caller. This keeps the queue package a thin infrastructure layer with no business logic dependency.

## Concurrent safety

The Postgres implementation uses `FOR UPDATE SKIP LOCKED` via `DatabasePort.tx.asyncJobs.dequeue`. Multiple worker instances running against the same database will never process the same job twice.
