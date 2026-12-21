import type { AsyncJob, DatabasePort, EnqueueJobData, QueueConfig } from '@freemium-guard/shared'
import { backoffMs } from './backoff.js'
import type { HandlerMap, QueuePort } from './port.js'

export interface PostgresQueueOptions {
  /** DatabasePort to use for all queue operations. */
  db: DatabasePort
  /** Handler functions by job type. Missing job types cause the job to fail immediately. */
  handlers: HandlerMap
  /** Queue configuration. Defaults match QueueConfig defaults from shared. */
  config?: Partial<QueueConfig>
  /**
   * Optional app id filter.
   * When set, only jobs with this appId are dequeued by this worker.
   */
  appId?: string
  /**
   * Base delay in ms for exponential backoff on failure.
   * Default: 1000. Set to 0 in tests to retry without wall-clock delay.
   */
  backoffBase?: number
}

/**
 * Postgres-backed queue worker using FOR UPDATE SKIP LOCKED.
 *
 * Uses DatabasePort.transaction().asyncJobs for all queue operations.
 * Handles retries with exponential backoff, dead-letter on max attempts,
 * and graceful shutdown by draining in-flight jobs.
 *
 * Only needed when twoPhase: true.
 */
export class PostgresQueue implements QueuePort {
  private readonly db: DatabasePort
  private readonly handlers: HandlerMap
  private readonly pollIntervalMs: number
  private readonly batchSize: number
  private readonly maxAttempts: number
  private readonly appId: string | undefined
  private readonly backoffBase: number

  private timer: ReturnType<typeof setTimeout> | null = null
  private started = false
  private stopped = false
  /** Active handler promises for in-flight jobs. */
  private readonly inFlight = new Set<Promise<void>>()
  /** Job ID -> earliest eligible retry timestamp (ms since epoch). */
  private readonly retryAt = new Map<string, number>()

  constructor(options: PostgresQueueOptions) {
    this.db = options.db
    this.handlers = options.handlers
    this.pollIntervalMs = options.config?.pollIntervalMs ?? 5000
    this.batchSize = options.config?.batchSize ?? 10
    this.maxAttempts = options.config?.maxAttempts ?? 3
    this.appId = options.appId
    this.backoffBase = options.backoffBase ?? 1000
  }

  async enqueue(data: EnqueueJobData): Promise<AsyncJob> {
    return this.db.transaction((tx) =>
      tx.asyncJobs.enqueue({
        ...data,
        maxAttempts: data.maxAttempts ?? this.maxAttempts,
      }),
    )
  }

  start(): void {
    if (this.stopped || this.started) return
    this.started = true
    this._schedule()
  }

  private _schedule(): void {
    if (this.stopped) return
    this.timer = setTimeout(() => {
      this.timer = null
      void this._tick()
    }, this.pollIntervalMs)
  }

  private async _tick(): Promise<void> {
    if (this.stopped) return
    await this.runOnce()
    if (!this.stopped) this._schedule()
  }

  async runOnce(): Promise<number> {
    const dequeued = await this.db.transaction((tx) =>
      tx.asyncJobs.dequeue({
        appId: this.appId,
        batchSize: this.batchSize,
        lockDurationMs: 30_000,
      }),
    )

    if (dequeued.length === 0) return 0

    const now = Date.now()
    const toProcess: AsyncJob[] = []

    // Split: eligible to run now vs not yet eligible (backoff still active)
    for (const job of dequeued) {
      const eligibleAt = this.retryAt.get(job.id) ?? 0
      if (now >= eligibleAt) {
        toProcess.push(job)
      } else {
        // Release back to pending so the next poll can reconsider it
        await this.db.transaction((tx) => tx.asyncJobs.updateStatus(job.id, 'pending'))
      }
    }

    if (toProcess.length === 0) return 0

    // Process all eligible jobs concurrently, track in-flight
    const promises = toProcess.map((job) => {
      let p: Promise<void>
      p = this._processJob(job).finally(() => {
        this.inFlight.delete(p)
      })
      this.inFlight.add(p)
      return p
    })

    await Promise.allSettled(promises)
    return toProcess.length
  }

  private async _processJob(job: AsyncJob): Promise<void> {
    const handler = this.handlers[job.jobType]

    try {
      if (!handler) {
        throw new Error(`No handler registered for job type: ${job.jobType}`)
      }
      await handler(job)
      await this.db.transaction((tx) => tx.asyncJobs.updateStatus(job.id, 'completed'))
      this.retryAt.delete(job.id)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)

      // job.attempts was already incremented by dequeue
      if (job.attempts >= job.maxAttempts) {
        // All attempts exhausted: move to dead letter
        await this.db.transaction((tx) => tx.asyncJobs.updateStatus(job.id, 'dead', msg))
        this.retryAt.delete(job.id)
      } else {
        // Schedule retry with exponential backoff + jitter
        const delay = backoffMs(job.attempts, this.backoffBase, 60_000)
        this.retryAt.set(job.id, Date.now() + delay)
        // Put back as pending so it can be dequeued after the delay
        await this.db.transaction((tx) => tx.asyncJobs.updateStatus(job.id, 'pending', msg))
      }
    }
  }

  async stop(): Promise<void> {
    this.stopped = true
    if (this.timer !== null) {
      clearTimeout(this.timer)
      this.timer = null
    }
    // Wait for all in-flight jobs to complete
    if (this.inFlight.size > 0) {
      await Promise.allSettled(Array.from(this.inFlight))
    }
  }

  async drain(): Promise<void> {
    // Run poll cycles until there is nothing left to process
    let processed: number
    do {
      processed = await this.runOnce()
    } while (processed > 0)
    await this.stop()
  }
}
