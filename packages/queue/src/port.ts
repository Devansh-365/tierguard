import type { AsyncJob, AsyncJobType, EnqueueJobData } from '@freemium-guard/shared'

/** Handler function for a specific job type. Throw to signal failure and trigger retry. */
export type JobHandler = (job: AsyncJob) => Promise<void>

/** Handler map: job type to async handler function. */
export type HandlerMap = Partial<Record<AsyncJobType, JobHandler>>

/**
 * QueuePort: the primary interface for the async job queue.
 *
 * The default implementation uses Postgres FOR UPDATE SKIP LOCKED via DatabasePort.
 * Adapters for Vercel Queues, BullMQ, and Inngest are in the adapters/ directory.
 * The queue package is only needed when twoPhase: true.
 */
export interface QueuePort {
  /**
   * Enqueue a job for async processing.
   * Returns the created AsyncJob record.
   */
  enqueue(data: EnqueueJobData): Promise<AsyncJob>

  /**
   * Start the poll loop. Non-blocking: schedules the first poll after pollIntervalMs.
   * No-op if already started or stopped.
   */
  start(): void

  /**
   * Stop the queue worker gracefully.
   * Clears timers and waits for all in-flight jobs to settle before resolving.
   * Safe to call multiple times.
   */
  stop(): Promise<void>

  /**
   * Process all currently pending jobs then stop.
   * Runs poll cycles until a cycle returns zero processed jobs.
   */
  drain(): Promise<void>

  /**
   * Run a single poll cycle: dequeue up to batchSize jobs, process all of them,
   * and wait for every handler to settle.
   * Returns the number of jobs that were dispatched to handlers.
   * No timer is set or cleared. Use this in serverless functions or cron handlers
   * where long-lived processes are not needed.
   */
  runOnce(): Promise<number>
}
