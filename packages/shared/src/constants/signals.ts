import type { LinkTier, SignalCategory, SignalType } from '../types/signal.js'

/**
 * Signal catalogue entry (section 3.3).
 * Defines the default properties for each signal type.
 */
export interface SignalCatalogueEntry {
  readonly type: SignalType
  readonly confidence: number
  readonly linkTier: LinkTier
  readonly linkable: boolean
  /**
   * Maximum number of accounts that can share this signal value before
   * fan-out scoring is skipped for this signal (crowding decay still applies
   * before the cap). null = not applicable (non-linkable signals).
   */
  readonly fanOutCap: number | null
  readonly category: SignalCategory
}

/**
 * The full signal catalogue (section 3.3).
 *
 * CR1 note: Device cookie is SOFT (not hard). It contributes strong evidence
 * (0.75 confidence) but does NOT trigger automatic cluster merges. Only
 * near-zero false-positive identity signals are hard.
 */
export const SIGNAL_CATALOGUE: readonly SignalCatalogueEntry[] = [
  {
    type: 'oauth_sub',
    confidence: 0.97,
    linkTier: 'hard',
    linkable: true,
    fanOutCap: 5,
    category: 'IDENTITY',
  },
  {
    type: 'card_fingerprint',
    confidence: 0.95,
    linkTier: 'hard',
    linkable: true,
    fanOutCap: 10,
    category: 'IDENTITY',
  },
  {
    type: 'email_norm',
    confidence: 0.9,
    linkTier: 'hard',
    linkable: true,
    fanOutCap: 10,
    category: 'IDENTITY',
  },
  {
    type: 'phone',
    confidence: 0.85,
    linkTier: 'hard',
    linkable: true,
    fanOutCap: 10,
    category: 'IDENTITY',
  },
  {
    type: 'device_cookie',
    confidence: 0.75,
    // Hard: a first-party cookie shared by several accounts means one browser opened them all,
    // so it groups accounts like an email does. The fingerprint stays soft because identical
    // devices (same phone model, same OS build) collide on it.
    linkTier: 'hard',
    linkable: true,
    fanOutCap: 15,
    category: 'DEVICE',
  },
  {
    type: 'fingerprint',
    confidence: 0.5,
    linkTier: 'soft',
    linkable: true,
    fanOutCap: 20,
    category: 'DEVICE',
  },
  {
    type: 'botd_verdict',
    confidence: 0.7,
    linkTier: 'soft',
    linkable: false,
    fanOutCap: null,
    category: 'BEHAVIOUR',
  },
  {
    type: 'radar_multi_account',
    confidence: 0.85,
    linkTier: 'soft',
    linkable: false,
    fanOutCap: null,
    category: 'IDENTITY',
  },
  {
    type: 'stytch_visitor_id',
    confidence: 0.8,
    linkTier: 'hard',
    linkable: true,
    fanOutCap: 15,
    category: 'DEVICE',
  },
  {
    type: 'bin_last4_expiry',
    confidence: 0.8,
    linkTier: 'soft',
    linkable: true,
    fanOutCap: 10,
    category: 'PAYMENT',
  },
  {
    type: 'billing_name_postal',
    confidence: 0.45,
    linkTier: 'soft',
    linkable: true,
    fanOutCap: 20,
    category: 'PAYMENT',
  },
  {
    type: 'email_stem',
    confidence: 0.3,
    linkTier: 'soft',
    linkable: true,
    fanOutCap: 20,
    category: 'EMAIL',
  },
  {
    type: 'ip',
    confidence: 0.15,
    linkTier: 'soft',
    linkable: true,
    fanOutCap: 50,
    category: 'NETWORK',
  },
  {
    type: 'ip_v6_64',
    confidence: 0.15,
    linkTier: 'soft',
    linkable: true,
    fanOutCap: 50,
    category: 'NETWORK',
  },
  {
    type: 'asn',
    confidence: 0.1,
    linkTier: 'soft',
    linkable: false,
    fanOutCap: null,
    category: 'NETWORK',
  },
  {
    type: 'ua_hash',
    confidence: 0.05,
    linkTier: 'soft',
    linkable: true,
    fanOutCap: 50,
    category: 'NETWORK',
  },
] as const

/** Fast lookup map from signal type to catalogue entry. */
export const SIGNAL_CATALOGUE_MAP = new Map<SignalType, SignalCatalogueEntry>(
  SIGNAL_CATALOGUE.map((e) => [e.type, e]),
)

/** Hard signal types that trigger cluster merges via union-find. */
export const HARD_SIGNAL_TYPES = new Set<SignalType>(
  SIGNAL_CATALOGUE.filter((e) => e.linkTier === 'hard').map((e) => e.type),
)

/**
 * Per-category score caps (section 3.4 step 3).
 * The sum of scores in each category is capped to prevent any one
 * category from dominating the final score.
 */
export const CATEGORY_CAPS: Record<SignalCategory, number> = {
  IDENTITY: 60,
  DEVICE: 30,
  BEHAVIOUR: 20,
  PAYMENT: 25,
  EMAIL: 15,
  NETWORK: 20,
}
