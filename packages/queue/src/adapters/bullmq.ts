import type { EnqueueJobData } from '@freemium-guard/shared'

/**
 * Minimum interface for a BullMQ Queue.
 * Matches the shape of the BullMQ Queue.add method.
 * No import of bullmq is required.
 */
export interface BullMQQueueClient {
  add(
    name: string,
    data: Record<string, unknown>,
    opts?: {
      attempts?: number
      backoff?: { type: string; delay: number }
    },
  ): Promise<{ id?: string | null }>
}

export interface BullMQAdapterOptions {
  /** BullMQ Queue instance (from the bullmq package). */
  queue: BullMQQueueClient
  /** Optional app id tag written into job data. */
  appId?: string
}

/**
 * BullMQ adapter for freemium-guard.
 *
 * Usage:
 * ```ts
 * import { Queue, Worker } from 'bullmq'
 * import { BullMQAdapter } from '@freemium-guard/queue/adapters/bullmq'
 *
 * const q = new Queue('freemium-guard', { connection: redis })
 * const adapter = new BullMQAdapter({ queue: q })
 *
 * // Enqueue from your auth handler:
 * await adapter.enqueue({ appId: 'default', jobType: 'enrich_signals', payload: { accountId } })
 *
 * // Process in a BullMQ Worker:
 * new Worker('freemium-guard', async (job) => {
 *   if (job.name === 'enrich_signals') { ... }
 * }, { connection: redis })
 * ```
 */
export class BullMQAdapter {
  private readonly queue: BullMQQueueClient
  private readonly appId: string

  constructor(options: BullMQAdapterOptions) {
    this.queue = options.queue
    this.appId = options.appId ?? 'default'
  }

  async enqueue(data: EnqueueJobData): Promise<{ id?: string | null }> {
    return this.queue.add(
      data.jobType,
      {
        appId: data.appId ?? this.appId,
        jobType: data.jobType,
        payload: data.payload,
      },
      {
        attempts: data.maxAttempts ?? 3,
        backoff: { type: 'exponential', delay: 1000 },
      },
    )
  }
}
