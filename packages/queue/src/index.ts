/**
 * @freemium-guard/queue
 *
 * Async job queue for freemium-guard. Only needed when twoPhase: true.
 *
 * Default implementation: Postgres FOR UPDATE SKIP LOCKED via DatabasePort.
 * Adapter interfaces for Vercel Queues, BullMQ, and Inngest (no extra deps).
 */

export type { BullMQAdapterOptions, BullMQQueueClient } from './adapters/bullmq.js'
export { BullMQAdapter } from './adapters/bullmq.js'
export type { InngestAdapterOptions, InngestClient } from './adapters/inngest.js'
export { InngestAdapter } from './adapters/inngest.js'
export type {
  VercelQueueAdapterOptions,
  VercelQueueClient,
  VercelQueueMessage,
} from './adapters/vercel.js'
export { VercelQueueAdapter } from './adapters/vercel.js'
export type { HandlerMap, JobHandler, QueuePort } from './port.js'
export type { PostgresQueueOptions } from './postgres-queue.js'
export { PostgresQueue } from './postgres-queue.js'
