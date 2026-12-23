import { TIER_THRESHOLDS } from '@tierguard/shared'

export type Tier = 'allow' | 'allow_reduced' | 'step_up' | 'hold' | 'deny'

export const TIERS: Array<{
  tier: Tier
  label: string
  min: number
  max: number
  outcome: string
}> = [
  {
    tier: 'allow',
    label: 'Allow',
    min: 0,
    max: TIER_THRESHOLDS.ALLOW_MAX,
    outcome: 'Full free credits',
  },
  {
    tier: 'allow_reduced',
    label: 'Allow reduced',
    min: TIER_THRESHOLDS.ALLOW_REDUCED_MIN,
    max: TIER_THRESHOLDS.ALLOW_REDUCED_MAX,
    outcome: 'Smaller grant, cheaper model',
  },
  {
    tier: 'step_up',
    label: 'Step up',
    min: TIER_THRESHOLDS.STEP_UP_MIN,
    max: TIER_THRESHOLDS.STEP_UP_MAX,
    outcome: 'Phone or card check first',
  },
  {
    tier: 'hold',
    label: 'Hold',
    min: TIER_THRESHOLDS.HOLD_MIN,
    max: TIER_THRESHOLDS.HOLD_MAX,
    outcome: 'Credits wait for a review',
  },
  {
    tier: 'deny',
    label: 'Deny',
    min: TIER_THRESHOLDS.DENY_MIN,
    max: 100,
    outcome: 'No free credits',
  },
]

export function tierInfo(tier: string): (typeof TIERS)[number] {
  return TIERS.find((t) => t.tier === tier) ?? (TIERS[0] as (typeof TIERS)[number])
}

/** Hold and deny are the farm states; they get the accent colour. */
export function isRisky(tier: string): boolean {
  return tier === 'hold' || tier === 'deny'
}

/** One word for the verdict sentence: "You look like a ___ user". */
export function verdictWord(tier: string): string {
  switch (tier) {
    case 'allow':
      return 'genuine'
    case 'allow_reduced':
      return 'slightly risky'
    case 'step_up':
      return 'risky'
    default:
      return 'suspicious'
  }
}

/** Plain-language names for reason codes, so nobody has to read CARD_FINGERPRINT_MATCH. */
export const REASON_TEXT: Record<string, string> = {
  OAUTH_SUB_MATCH: 'Same Google or GitHub login as another account',
  CARD_FINGERPRINT_MATCH: 'Same payment card as another account',
  EMAIL_NORM_MATCH: 'Same inbox as another account (dots or +tags removed)',
  PHONE_MATCH: 'Same phone number as another account',
  DEVICE_COOKIE_MATCH: 'Same browser cookie as another account',
  DEVICE_SHARED: 'Several accounts opened from this one browser',
  FINGERPRINT_MATCH: 'Same device as another account',
  BOTD_AUTOMATION: 'Browser looks automated',
  STYTCH_VISITOR_MATCH: 'Same device ID as another account',
  IP_MATCH: 'Same network address as another account',
  IP_V6_64_MATCH: 'Same home network as another account',
  ASN_DATACENTER: 'Signed up from a data centre or VPN',
  USER_AGENT_MATCH: 'Same browser version as another account',
  CARD_BIN_MATCH: 'Card from the same bank range and expiry',
  BILLING_ADDRESS_MATCH: 'Same billing name and postcode',
  EMAIL_STEM_SIMILARITY: 'Email looks like a numbered copy of another',
  RADAR_MULTI_ACCOUNT: 'Stripe Radar flagged this card on many accounts',
  CLUSTER_ABUSE: 'Linked to a group of accounts',
  CLUSTER_OVERSIZED: 'Linked group is unusually large',
  CLUSTER_BANNED: 'Linked to a banned group',
  BURST_RATE_LIMIT: 'Many sign-ups in a short time',
}

export type Reason = { code: string; description?: string; points: number; category?: string }

export function reasonText(r: Reason): string {
  return REASON_TEXT[r.code] ?? r.description ?? r.code
}
