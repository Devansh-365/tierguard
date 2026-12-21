import { createInMemoryDatabase } from '@freemium-guard/shared/testing'
import { describe, expect, it } from 'vitest'
import { BullMQAdapter } from './adapters/bullmq.js'
import { InngestAdapter } from './adapters/inngest.js'
import { VercelQueueAdapter } from './adapters/vercel.js'
import { PostgresQueue } from './postgres-queue.js'

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeQueue(
  handlers: ConstructorParameters<typeof PostgresQueue>[0]['handlers'],
  overrides?: Partial<ConstructorParameters<typeof PostgresQueue>[0]>,
) {
  const db = createInMemoryDatabase()
  const queue = new PostgresQueue({
    db,
    handlers,
    appId: 'test',
    backoffBase: 0, // immediate retry in tests
    config: { pollIntervalMs: 50, batchSize: 10, maxAttempts: 3 },
    ...overrides,
  })
  return { db, queue }
}

// ---------------------------------------------------------------------------
// Core: enqueue / dequeue
// ---------------------------------------------------------------------------

describe('PostgresQueue: enqueue and dequeue', () => {
  it('enqueues a job and runOnce processes it', async () => {
    const handled: string[] = []
    const { queue } = makeQueue({
      enrich_signals: async (job) => {
        handled.push(job.id)
      },
    })

    const job = await queue.enqueue({
      appId: 'test',
      jobType: 'enrich_signals',
      payload: { accountId: 'acc-1' },
    })

    expect(job.status).toBe('pending')
    expect(job.attempts).toBe(0)

    const count = await queue.runOnce()
    expect(count).toBe(1)
    expect(handled).toHaveLength(1)
    expect(handled[0]).toBe(job.id)
  })

  it('runOnce returns 0 when no jobs are pending', async () => {
    const { queue } = makeQueue({})
    const count = await queue.runOnce()
    expect(count).toBe(0)
  })

  it('enqueued job status is completed after successful processing', async () => {
    const { db, queue } = makeQueue({
      rescore: async () => {},
    })

    const _job = await queue.enqueue({ appId: 'test', jobType: 'rescore', payload: {} })
    await queue.runOnce()

    const stored = await db.transaction((tx) =>
      tx.asyncJobs.dequeue({ appId: 'test', batchSize: 1 }),
    )
    // No pending jobs remain after completion
    expect(stored).toHaveLength(0)
  })
})

// ---------------------------------------------------------------------------
// Core: retry then success
// ---------------------------------------------------------------------------

describe('PostgresQueue: retry then success', () => {
  it('retries a failing job and completes on second attempt', async () => {
    let calls = 0
    const { db, queue } = makeQueue({
      enrich_signals: async () => {
        calls++
        if (calls === 1) throw new Error('transient error')
      },
    })

    const _job = await queue.enqueue({
      appId: 'test',
      jobType: 'enrich_signals',
      payload: {},
      maxAttempts: 3,
    })

    // First run: handler throws, job goes back to pending
    await queue.runOnce()
    expect(calls).toBe(1)

    // Second run: handler succeeds
    await queue.runOnce()
    expect(calls).toBe(2)

    // Job should now be completed (verify by trying to dequeue - nothing pending)
    const remaining = await db.transaction((tx) =>
      tx.asyncJobs.dequeue({ appId: 'test', batchSize: 10 }),
    )
    expect(remaining).toHaveLength(0)
  })
})

// ---------------------------------------------------------------------------
// Core: dead letter after max attempts
// ---------------------------------------------------------------------------

describe('PostgresQueue: dead letter', () => {
  it('marks job dead after exhausting all attempts', async () => {
    let calls = 0
    const { db, queue } = makeQueue(
      {
        enrich_signals: async () => {
          calls++
          throw new Error('always fails')
        },
      },
      { config: { maxAttempts: 3, pollIntervalMs: 50, batchSize: 10 } },
    )

    await queue.enqueue({
      appId: 'test',
      jobType: 'enrich_signals',
      payload: {},
      maxAttempts: 3,
    })

    await queue.runOnce() // attempt 1 - fails, back to pending
    await queue.runOnce() // attempt 2 - fails, back to pending
    await queue.runOnce() // attempt 3 - fails, dead

    expect(calls).toBe(3)

    // Verify no pending jobs remain (dead jobs are not re-queued)
    const pending = await db.transaction((tx) =>
      tx.asyncJobs.dequeue({ appId: 'test', batchSize: 10 }),
    )
    expect(pending).toHaveLength(0)
  })

  it('no handler causes immediate dead-letter on first attempt', async () => {
    const { db, queue } = makeQueue(
      {}, // no handlers registered
      { config: { maxAttempts: 1, pollIntervalMs: 50, batchSize: 10 } },
    )

    await queue.enqueue({
      appId: 'test',
      jobType: 'enrich_signals',
      payload: {},
      maxAttempts: 1,
    })

    await queue.runOnce()

    const pending = await db.transaction((tx) =>
      tx.asyncJobs.dequeue({ appId: 'test', batchSize: 10 }),
    )
    expect(pending).toHaveLength(0)
  })
})

// ---------------------------------------------------------------------------
// Core: runOnce (serverless / cron usage)
// ---------------------------------------------------------------------------

describe('PostgresQueue: runOnce (serverless)', () => {
  it('processes a batch of jobs in one call without starting timers', async () => {
    const handled: string[] = []
    const { queue } = makeQueue({
      sweep_chunk: async (job) => {
        handled.push(job.id)
      },
      notify_host: async (job) => {
        handled.push(job.id)
      },
    })

    await queue.enqueue({ appId: 'test', jobType: 'sweep_chunk', payload: {} })
    await queue.enqueue({ appId: 'test', jobType: 'sweep_chunk', payload: {} })
    await queue.enqueue({ appId: 'test', jobType: 'notify_host', payload: {} })

    const count = await queue.runOnce()
    expect(count).toBe(3)
    expect(handled).toHaveLength(3)
  })
})

// ---------------------------------------------------------------------------
// Core: drain
// ---------------------------------------------------------------------------

describe('PostgresQueue: drain', () => {
  it('drain processes all pending jobs then stops', async () => {
    const handled: string[] = []
    const { queue } = makeQueue(
      {
        rescore: async (job) => {
          handled.push(job.id)
        },
      },
      { config: { batchSize: 2, pollIntervalMs: 50, maxAttempts: 3 } },
    )

    // Enqueue more jobs than a single batch
    for (let i = 0; i < 5; i++) {
      await queue.enqueue({ appId: 'test', jobType: 'rescore', payload: { i } })
    }

    await queue.drain()

    expect(handled).toHaveLength(5)
  })
})

// ---------------------------------------------------------------------------
// Core: stop drains in-flight
// ---------------------------------------------------------------------------

describe('PostgresQueue: stop', () => {
  it('stop waits for in-flight jobs before resolving', async () => {
    let resolveHandler: (() => void) | undefined
    const handlerDone = new Promise<void>((res) => {
      resolveHandler = res
    })
    let handlerStarted = false

    const { queue } = makeQueue({
      notify_host: async () => {
        handlerStarted = true
        await handlerDone
      },
    })

    await queue.enqueue({ appId: 'test', jobType: 'notify_host', payload: {} })

    // Start runOnce (doesn't await it yet)
    const runPromise = queue.runOnce()

    // Allow handler to start
    await Promise.resolve()
    await Promise.resolve()

    // Start stop concurrently
    const stopPromise = queue.stop()

    // Resolve the handler
    resolveHandler?.()

    // Both should settle
    await Promise.all([runPromise, stopPromise])
    expect(handlerStarted).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// Core: concurrent dequeue (two workers never process the same job)
// ---------------------------------------------------------------------------

describe('PostgresQueue: concurrent dequeue', () => {
  it('two workers sharing the same db never process the same job', async () => {
    const processedBy: Array<{ workerId: string; jobId: string }> = []
    const db = createInMemoryDatabase()

    function makeWorker(workerId: string): PostgresQueue {
      return new PostgresQueue({
        db,
        appId: 'test',
        backoffBase: 0,
        config: { pollIntervalMs: 50, batchSize: 10, maxAttempts: 3 },
        handlers: {
          enrich_signals: async (job) => {
            processedBy.push({ workerId, jobId: job.id })
          },
        },
      })
    }

    const worker1 = makeWorker('w1')
    const worker2 = makeWorker('w2')

    // Enqueue 4 jobs
    for (let i = 0; i < 4; i++) {
      await db.transaction((tx) =>
        tx.asyncJobs.enqueue({ appId: 'test', jobType: 'enrich_signals', payload: { i } }),
      )
    }

    // Both workers run concurrently
    await Promise.all([worker1.runOnce(), worker2.runOnce()])

    // Every job processed exactly once
    expect(processedBy).toHaveLength(4)

    const jobIds = processedBy.map((r) => r.jobId)
    const unique = new Set(jobIds)
    expect(unique.size).toBe(4) // no duplicates
  })
})

// ---------------------------------------------------------------------------
// Adapter: Vercel Queues
// ---------------------------------------------------------------------------

describe('VercelQueueAdapter', () => {
  it('enqueue sends a serialized message to the queue URL', async () => {
    const sent: Array<{ url: string; payload: string }> = []
    const fakeClient = {
      async sendMessage(queueUrl: string, payload: string) {
        sent.push({ url: queueUrl, payload })
        return { messageId: 'msg-1' }
      },
    }

    const adapter = new VercelQueueAdapter({
      client: fakeClient,
      queueUrl: 'https://vercel-queue.example.com/q',
      appId: 'test',
    })

    const result = await adapter.enqueue({
      appId: 'test',
      jobType: 'enrich_signals',
      payload: { accountId: 'acc-1' },
    })

    expect(result.messageId).toBe('msg-1')
    expect(sent).toHaveLength(1)
    expect(sent[0]?.url).toBe('https://vercel-queue.example.com/q')

    const body = JSON.parse(sent[0]?.payload ?? '{}') as Record<string, unknown>
    expect(body.jobType).toBe('enrich_signals')
    expect(body.appId).toBe('test')
  })

  it('createHandler dispatches to the correct handler', async () => {
    const fakeClient = {
      async sendMessage() {
        return { messageId: 'x' }
      },
    }
    const adapter = new VercelQueueAdapter({
      client: fakeClient,
      queueUrl: 'https://q.example.com',
    })

    const dispatched: string[] = []
    const handler = adapter.createHandler({
      enrich_signals: async (job) => {
        dispatched.push(job.jobType)
      },
    })

    const fakeReq = {
      async json() {
        return { appId: 'test', jobType: 'enrich_signals', payload: {}, maxAttempts: 3 }
      },
    }
    const response = await handler(fakeReq)
    expect(response.status).toBe(200)
    expect(dispatched).toEqual(['enrich_signals'])
  })
})

// ---------------------------------------------------------------------------
// Adapter: BullMQ
// ---------------------------------------------------------------------------

describe('BullMQAdapter', () => {
  it('enqueue calls queue.add with job name, data, and retry options', async () => {
    const added: Array<{ name: string; data: Record<string, unknown>; opts: unknown }> = []
    const fakeQueue = {
      async add(name: string, data: Record<string, unknown>, opts: unknown) {
        added.push({ name, data, opts })
        return { id: 'bull-job-1' }
      },
    }

    const adapter = new BullMQAdapter({ queue: fakeQueue, appId: 'test' })
    const result = await adapter.enqueue({
      appId: 'test',
      jobType: 'rescore',
      payload: { accountId: 'acc-2' },
      maxAttempts: 5,
    })

    expect(result.id).toBe('bull-job-1')
    expect(added).toHaveLength(1)
    expect(added[0]?.name).toBe('rescore')
    expect(added[0]?.data.jobType).toBe('rescore')

    const opts = added[0]?.opts as { attempts?: number; backoff?: unknown }
    expect(opts.attempts).toBe(5)
  })
})

// ---------------------------------------------------------------------------
// Adapter: Inngest
// ---------------------------------------------------------------------------

describe('InngestAdapter', () => {
  it('enqueue sends the correct Inngest event', async () => {
    const sent: Array<Array<{ name: string; data: Record<string, unknown> }>> = []
    const fakeClient = {
      async send(events: Array<{ name: string; data: Record<string, unknown> }>) {
        sent.push(events)
      },
    }

    const adapter = new InngestAdapter({ client: fakeClient, appId: 'test' })
    await adapter.enqueue({
      appId: 'test',
      jobType: 'update_cluster',
      payload: { clusterId: 'cl-1' },
    })

    expect(sent).toHaveLength(1)
    const events = sent[0] ?? []
    expect(events).toHaveLength(1)
    expect(events[0]?.name).toBe('freemium-guard/update_cluster')
    expect(events[0]?.data.jobType).toBe('update_cluster')
  })

  it('eventName builds the prefixed event name', () => {
    const adapter = new InngestAdapter({
      client: { async send() {} },
      eventPrefix: 'my-app',
    })
    expect(adapter.eventName('enrich_signals')).toBe('my-app/enrich_signals')
  })
})
