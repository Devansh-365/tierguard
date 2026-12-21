/**
 * Signal type identifiers matching the signal catalogue (section 3.3).
 * Each represents one kind of observable attribute tied to an account.
 */
export type SignalType =
  | 'oauth_sub'
  | 'card_fingerprint'
  | 'email_norm'
  | 'phone'
  | 'device_cookie'
  | 'fingerprint'
  | 'botd_verdict'
  | 'radar_multi_account'
  | 'stytch_visitor_id'
  | 'bin_last4_expiry'
  | 'billing_name_postal'
  | 'email_stem'
  | 'ip'
  | 'ip_v6_64'
  | 'asn'
  | 'ua_hash'

/** Link tier: hard signals trigger cluster merges; soft signals are evidence only. */
export type LinkTier = 'hard' | 'soft'

/** Signal category for category-capped noisy-OR scoring. */
export type SignalCategory = 'IDENTITY' | 'DEVICE' | 'BEHAVIOUR' | 'PAYMENT' | 'EMAIL' | 'NETWORK'

/** Source of a signal (built-in or from an external adapter). */
export type SignalSource = 'builtin' | 'stripe_radar' | 'stytch_dfp' | 'manual'

/**
 * A single observed signal row linking an account to a hashed value.
 * The bipartite graph is represented by rows in this table sharing the same
 * (appId, signalType, valueHash) triplet across different accountIds.
 */
export interface Signal {
  readonly id: string
  readonly appId: string
  readonly accountId: string
  readonly signalType: SignalType
  /** HMAC(value, secret) stored as hex string, or raw for non-PII signal types */
  readonly valueHash: string
  /** Non-sensitive metadata: { asn_name, country, is_datacenter } */
  readonly valueMeta: Record<string, unknown> | null
  /** Signal-type default confidence [0.0, 1.0] */
  readonly confidence: number
  readonly linkTier: LinkTier
  readonly source: SignalSource
  /**
   * When false this signal contributes direct points but does NOT participate
   * in bipartite fan-out lookups (e.g. BotD verdict, Radar multi-account).
   */
  readonly linkable: boolean
  readonly hmacKeyVersion: number
  readonly firstSeen: Date
  readonly lastSeen: Date
  readonly seenCount: number
}

/** Data needed to upsert a signal observation. */
export interface UpsertSignalData {
  appId: string
  accountId: string
  signalType: SignalType
  valueHash: string
  valueMeta?: Record<string, unknown> | null
  confidence: number
  linkTier: LinkTier
  source: SignalSource
  linkable: boolean
  hmacKeyVersion: number
}

/**
 * A signal as provided by an external SignalSource adapter before hashing.
 * The core hashes it before storage.
 */
export interface RawSignalInput {
  signalType: SignalType
  /** Raw (pre-hash) value. The core will HMAC this before storing. */
  rawValue: string
  valueMeta?: Record<string, unknown> | null
  confidence?: number
  linkTier?: LinkTier
  source?: SignalSource
  linkable?: boolean
}
