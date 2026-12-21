/**
 * Account status values.
 * active: Normal operation.
 * suspended: Temporarily blocked, can appeal.
 * banned: Permanently blocked via cluster or manual override.
 * appeal_pending: Under human review.
 */
export type AccountStatus = 'active' | 'suspended' | 'banned' | 'appeal_pending'

/**
 * A single registered account in one app deployment.
 * freemium-guard never stores raw PII: email/phone are stored as HMAC hashes only.
 */
export interface Account {
  /** UUID primary key */
  readonly id: string
  /** Host app identifier, defaults to 'default' */
  readonly appId: string
  /** Opaque identifier from the host app (e.g. user.id) */
  readonly externalId: string
  /** OAuth provider name: 'google', 'email', 'github', etc. */
  readonly provider: string | null
  /** OAuth sub / provider-specific identifier */
  readonly providerSub: string | null
  /** HMAC-SHA256(normalizedEmail, secret) stored as hex string */
  readonly emailNormHash: string
  /** HMAC-SHA256(E.164 phone, secret) stored as hex string, or null */
  readonly phoneHash: string | null
  /** Cluster this account belongs to, or null if no hard-signal links found yet */
  readonly clusterId: string | null
  readonly status: AccountStatus
  /** Precomputed risk score 0-100, updated by sweep or evaluate */
  readonly riskScore: number
  /** Precomputed tier from last full evaluation */
  readonly riskTier: string
  /** Which HMAC key version was used to hash this account's identifiers */
  readonly hmacKeyVersion: number
  readonly createdAt: Date
  readonly updatedAt: Date
}

/** Data needed to upsert an account. */
export interface UpsertAccountData {
  appId: string
  externalId: string
  provider?: string | null
  providerSub?: string | null
  emailNormHash: string
  phoneHash?: string | null
  hmacKeyVersion: number
}
