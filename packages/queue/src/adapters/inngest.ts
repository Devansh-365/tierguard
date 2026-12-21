import type { AsyncJobType, EnqueueJobData } from '@freemium-guard/shared'

/**
 * Minimum interface for an Inngest client.
 * Matches the shape of the Inngest SDK's send method.
 * No import of inngest is required.
 */
export interface InngestClient {
  send(events: Array<{ name: string; data: Record<string, unknown> }>): Promise<void>
}

export interface InngestAdapterOptions {
  /** Inngest client instance (from the inngest package). */
  client: InngestClient
  /**
   * Event name prefix used for all freemium-guard job events.
   * Default: 'freemium-guard'.
   */
  eventPrefix?: string
  /** Optional app id tag written into event data. */
  appId?: string
}

/**
 * Inngest adapter for freemium-guard.
 *
 * Usage:
 * ```ts
 * import { Inngest } from 'inngest'
 * import { InngestAdapter } from '@freemium-guard/queue/adapters/inngest'
 *
 * const inngest = new Inngest({ id: 'my-app' })
 * const adapter = new InngestAdapter({ client: inngest })
 *
 * // Enqueue from your auth handler:
 * await adapter.enqueue({ appId: 'default', jobType: 'enrich_signals', payload: { accountId } })
 *
 * // Handle in an Inngest function:
 * export const enrichSignals = inngest.createFunction(
 *   { id: 'enrich-signals' },
 *   { event: adapter.eventName('enrich_signals') },
 *   async ({ event }) => { ... },
 * )
 * ```
 */
export class InngestAdapter {
  private readonly client: InngestClient
  private readonly eventPrefix: string
  private readonly appId: string

  constructor(options: InngestAdapterOptions) {
    this.client = options.client
    this.eventPrefix = options.eventPrefix ?? 'freemium-guard'
    this.appId = options.appId ?? 'default'
  }

  async enqueue(data: EnqueueJobData): Promise<void> {
    await this.client.send([
      {
        name: this.eventName(data.jobType),
        data: {
          appId: data.appId ?? this.appId,
          jobType: data.jobType,
          payload: data.payload,
          maxAttempts: data.maxAttempts ?? 3,
        },
      },
    ])
  }

  /** Build the Inngest event name for a given job type. */
  eventName(jobType: AsyncJobType): string {
    return `${this.eventPrefix}/${jobType}`
  }
}
