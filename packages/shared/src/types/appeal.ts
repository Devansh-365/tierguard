export type AppealStatus = 'pending' | 'approved' | 'rejected' | 'withdrawn'

/**
 * An appeal filed by an account holder against a freeze or deny decision.
 * When a pending appeal exists on a frozen grant, the 48-hour clawback
 * timer is paused (UD5).
 */
export interface Appeal {
  readonly id: string
  readonly appId: string
  readonly accountId: string
  readonly grantId: string | null
  readonly decisionId: string | null
  readonly status: AppealStatus
  readonly reason: string
  readonly reviewedBy: string | null
  readonly reviewedAt: Date | null
  readonly createdAt: Date
}

export interface InsertAppealData {
  appId: string
  accountId: string
  grantId?: string | null
  decisionId?: string | null
  reason: string
}
