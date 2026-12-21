import type { AsyncJob, AsyncJobType, EnqueueJobData } from '@freemium-guard/shared'

/**
 * Minimum interface for a Vercel Queue client.
 * Matches the shape of @vercel/functions QueueClient.sendMessage.
 * No import of @vercel/functions is required.
 */
export interface VercelQueueClient {
  sendMessage(
    queueUrl: string,
    payload: string,
    options?: { delay?: number },
  ): Promise<{ messageId: string }>
}

export interface VercelQueueAdapterOptions {
  /** Vercel Queue client instance (from @vercel/functions). */
  client: VercelQueueClient
  /** Queue URL from the Vercel dashboard. */
  queueUrl: string
  /** Optional app id tag written into the message payload. */
  appId?: string
}

/** Message shape written to the Vercel Queue. */
export interface VercelQueueMessage {
  appId: string
  jobType: AsyncJobType
  payload: Record<string, unknown>
  maxAttempts: number
}

/**
 * Vercel Queues adapter for freemium-guard.
 *
 * Usage (in your Next.js or Vercel Functions code):
 * ```ts
 * import { QueueClient } from '@vercel/functions'
 * import { VercelQueueAdapter } from '@freemium-guard/queue/adapters/vercel'
 *
 * const adapter = new VercelQueueAdapter({
 *   client: new QueueClient(),
 *   queueUrl: process.env.FREEMIUM_GUARD_QUEUE_URL!,
 * })
 *
 * // Enqueue from your auth handler:
 * await adapter.enqueue({ appId: 'default', jobType: 'enrich_signals', payload: { accountId } })
 *
 * // Receive in your queue handler route (app/api/queue/route.ts):
 * export const POST = adapter.createHandler({
 *   enrich_signals: async (job) => { ... },
 * })
 * ```
 */
export class VercelQueueAdapter {
  private readonly client: VercelQueueClient
  private readonly queueUrl: string
  private readonly appId: string

  constructor(options: VercelQueueAdapterOptions) {
    this.client = options.client
    this.queueUrl = options.queueUrl
    this.appId = options.appId ?? 'default'
  }

  async enqueue(data: EnqueueJobData): Promise<{ messageId: string }> {
    const message: VercelQueueMessage = {
      appId: data.appId ?? this.appId,
      jobType: data.jobType,
      payload: data.payload,
      maxAttempts: data.maxAttempts ?? 3,
    }
    return this.client.sendMessage(this.queueUrl, JSON.stringify(message))
  }

  /**
   * Create a POST handler for your Vercel Queue receive endpoint.
   * Returns a function that accepts a Request-like object and resolves to a Response-like object.
   */
  createHandler(
    handlers: Partial<
      Record<AsyncJobType, (job: Pick<AsyncJob, 'jobType' | 'payload' | 'appId'>) => Promise<void>>
    >,
  ): (req: { json(): Promise<unknown> }) => Promise<{ status: number }> {
    return async (req) => {
      const body = (await req.json()) as VercelQueueMessage
      const handler = handlers[body.jobType]
      if (handler) {
        await handler({
          jobType: body.jobType,
          payload: body.payload,
          appId: body.appId,
        } as Pick<AsyncJob, 'jobType' | 'payload' | 'appId'>)
      }
      return { status: 200 }
    }
  }
}
