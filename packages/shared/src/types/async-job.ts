export type AsyncJobStatus = 'pending' | 'processing' | 'completed' | 'failed' | 'dead'

export type AsyncJobType =
  'enrich_signals' | 'update_cluster' | 'rescore' | 'sweep_chunk' | 'notify_host' | 'clawback_check'

/**
 * A job in the Postgres-backed async queue (section 3.6, only used when twoPhase: true).
 * Uses FOR UPDATE SKIP LOCKED for concurrent-safe dequeue.
 */
export interface AsyncJob {
  readonly id: string
  readonly appId: string
  readonly jobType: AsyncJobType
  readonly payload: Record<string, unknown>
  readonly status: AsyncJobStatus
  readonly attempts: number
  readonly maxAttempts: number
  readonly lockedUntil: Date | null
  /** Resumable sweep chunk cursor state */
  readonly cursorState: Record<string, unknown> | null
  readonly error: string | null
  readonly createdAt: Date
  readonly completedAt: Date | null
}

export interface EnqueueJobData {
  appId: string
  jobType: AsyncJobType
  payload: Record<string, unknown>
  maxAttempts?: number
}

export interface DequeueOptions {
  appId?: string
  jobTypes?: AsyncJobType[]
  batchSize?: number
  lockDurationMs?: number
}
