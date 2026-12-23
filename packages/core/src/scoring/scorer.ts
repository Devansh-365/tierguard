import type { DecisionReason, SignalCategory, SignalType } from '@tierguard/shared'
import {
  CATEGORY_CAPS,
  DEVICE_SHARE_HOLD_AT,
  DEVICE_SHARE_STEP_UP_AT,
  LINKAGE_GATE_CAP,
  ReasonCode,
  TIER_THRESHOLDS,
} from '@tierguard/shared'

/**
 * Per-signal input to the scoring engine.
 * The evaluate() pipeline collects these after upserting signals and
 * calling findCoSharing for each linkable signal.
 */
export interface SignalScore {
  signalType: SignalType
  confidence: number
  linkable: boolean
  linkTier: 'hard' | 'soft'
  category: SignalCategory
  /**
   * Total number of accounts sharing this signal value (including current account).
   * From findCoSharing(limit = fanOutCap + 1).length. Used in crowding decay.
   * 1 means unique to this account (no co-sharing), contributes 0 fan-out points.
   */
  totalSharingCount: number
}

export interface ScorerInput {
  signals: SignalScore[]
  /** True when the account's cluster has 3+ members who have each claimed benefits. */
  hasClusterAbuse: boolean
}

export interface ScorerOutput {
  /** Sum of capped category scores before the linkage gate. */
  rawScore: number
  /** Final score after the linkage gate is applied. */
  finalScore: number
  reasons: readonly DecisionReason[]
  hasIdentityLinkage: boolean
  hasDeviceLinkage: boolean
}

const SIGNAL_REASON: Partial<Record<SignalType, ReasonCode>> = {
  oauth_sub: ReasonCode.OAUTH_SUB_MATCH,
  card_fingerprint: ReasonCode.CARD_FINGERPRINT_MATCH,
  email_norm: ReasonCode.EMAIL_NORM_MATCH,
  phone: ReasonCode.PHONE_MATCH,
  device_cookie: ReasonCode.DEVICE_COOKIE_MATCH,
  fingerprint: ReasonCode.FINGERPRINT_MATCH,
  botd_verdict: ReasonCode.BOTD_AUTOMATION,
  stytch_visitor_id: ReasonCode.STYTCH_VISITOR_MATCH,
  ip: ReasonCode.IP_MATCH,
  ip_v6_64: ReasonCode.IP_V6_64_MATCH,
  asn: ReasonCode.ASN_DATACENTER,
  bin_last4_expiry: ReasonCode.CARD_BIN_MATCH,
  billing_name_postal: ReasonCode.BILLING_ADDRESS_MATCH,
  email_stem: ReasonCode.EMAIL_STEM_SIMILARITY,
  radar_multi_account: ReasonCode.RADAR_MULTI_ACCOUNT,
  ua_hash: ReasonCode.USER_AGENT_MATCH,
}

function describe(code: ReasonCode, n: number): string {
  const others = n - 1
  switch (code) {
    case ReasonCode.OAUTH_SUB_MATCH:
      return `OAuth sub matched ${others} other account(s)`
    case ReasonCode.CARD_FINGERPRINT_MATCH:
      return `Card fingerprint matched ${others} other account(s)`
    case ReasonCode.EMAIL_NORM_MATCH:
      return `Normalized email matched ${others} other account(s)`
    case ReasonCode.PHONE_MATCH:
      return `Phone number matched ${others} other account(s)`
    case ReasonCode.DEVICE_COOKIE_MATCH:
      return `Device cookie shared by ${n} account(s)`
    case ReasonCode.FINGERPRINT_MATCH:
      return `Browser fingerprint shared by ${n} account(s)`
    case ReasonCode.BOTD_AUTOMATION:
      return 'Bot or automation traffic detected'
    case ReasonCode.STYTCH_VISITOR_MATCH:
      return `Stytch DFP visitor ID shared by ${n} account(s)`
    case ReasonCode.IP_MATCH:
      return `IP address shared by ${n} account(s)`
    case ReasonCode.IP_V6_64_MATCH:
      return `IPv6 /64 prefix shared by ${n} account(s)`
    case ReasonCode.ASN_DATACENTER:
      return 'Datacenter or VPN ASN'
    case ReasonCode.USER_AGENT_MATCH:
      return `Browser user agent shared by ${n} account(s)`
    case ReasonCode.CARD_BIN_MATCH:
      return `BIN/last4/expiry shared by ${n} account(s)`
    case ReasonCode.BILLING_ADDRESS_MATCH:
      return `Billing name and postal code shared by ${n} account(s)`
    case ReasonCode.EMAIL_STEM_SIMILARITY:
      return `Email stem similar to ${others} other account(s)`
    case ReasonCode.RADAR_MULTI_ACCOUNT:
      return 'Stripe Radar multi-account signal'
    default:
      return String(code)
  }
}

/**
 * Pure scoring engine implementing the Category-Capped Noisy-OR Hybrid model
 * from section 3.4 of the architecture plan.
 *
 * Steps:
 *   0. Non-linkable signals: direct points (confidence * 100)
 *   1. Linkable signals: bipartite fan-out with crowding decay for soft signals
 *      (p / sqrt(n - 1) where n = total accounts sharing the value)
 *   2. Category aggregation with per-category caps
 *   3. Cluster abuse bonus (+20 to IDENTITY, within cap)
 *   4. Linkage gate: cap at LINKAGE_GATE_CAP when no IDENTITY or DEVICE linkage found
 *   5. Shared-browser floor: 3+ accounts on one device cookie score at least step-up,
 *      5+ at least hold (DEVICE_SHARE_STEP_UP_AT / DEVICE_SHARE_HOLD_AT)
 */
export function computeScore(input: ScorerInput): ScorerOutput {
  const reasons: DecisionReason[] = []
  const categoryTotals = new Map<SignalCategory, number>()
  let hasIdentityLinkage = false
  let hasDeviceLinkage = false

  for (const sig of input.signals) {
    const code = SIGNAL_REASON[sig.signalType]
    if (!code) continue

    const basePoints = sig.confidence * 100
    let rawPoints = 0

    if (!sig.linkable) {
      // Step 0: non-linkable direct points (verdicts, ASN flags)
      rawPoints = basePoints
    } else {
      // Step 1: bipartite fan-out scoring
      const n = sig.totalSharingCount
      if (n >= 2) {
        if (sig.linkTier === 'hard') {
          // Hard signals: no crowding decay
          rawPoints = basePoints
        } else {
          // Soft signals: crowding decay p / sqrt(n - 1)
          rawPoints = basePoints / Math.sqrt(n - 1)
        }
      }
      // n == 1 (unique signal): 0 points
    }

    if (rawPoints > 0) {
      const existing = categoryTotals.get(sig.category) ?? 0
      categoryTotals.set(sig.category, existing + rawPoints)

      // Track linkage for the gate check
      if (sig.linkable && sig.totalSharingCount >= 2) {
        if (sig.category === 'IDENTITY') hasIdentityLinkage = true
        if (sig.category === 'DEVICE') hasDeviceLinkage = true
      }

      reasons.push({
        code,
        category: sig.category,
        points: Math.round(rawPoints),
        description: sig.linkable ? describe(code, sig.totalSharingCount) : describe(code, 1),
      })
    }
  }

  // Step 2: aggregate with category caps
  let rawScore = 0
  for (const [cat, total] of categoryTotals) {
    const cap = CATEGORY_CAPS[cat] ?? 100
    rawScore += Math.min(total, cap)
  }
  rawScore = Math.min(100, Math.round(rawScore))

  // Step 3: cluster abuse bonus (+20 to IDENTITY category, within cap)
  if (input.hasClusterAbuse) {
    const prevIdentity = categoryTotals.get('IDENTITY') ?? 0
    const identityCap = CATEGORY_CAPS.IDENTITY
    const cappedPrev = Math.min(prevIdentity, identityCap)
    const cappedNew = Math.min(prevIdentity + 20, identityCap)
    const bonus = Math.round(cappedNew - cappedPrev)
    if (bonus > 0) {
      rawScore = Math.min(100, rawScore + bonus)
      reasons.push({
        code: ReasonCode.CLUSTER_ABUSE,
        category: 'IDENTITY',
        points: bonus,
        description: 'Cluster has 3 or more members who have claimed benefits',
      })
    }
  }

  // Step 4: linkage gate
  let finalScore = rawScore
  if (!hasIdentityLinkage && !hasDeviceLinkage && finalScore > LINKAGE_GATE_CAP) {
    finalScore = LINKAGE_GATE_CAP
  }

  // Step 5: shared-browser floor. Category caps keep device points at 30 or less, so without
  // this a farm run from one browser with fresh emails would never leave 'allow'.
  const deviceShare = sharedBrowserFloor(input.signals)
  if (deviceShare && deviceShare.floor > finalScore) {
    reasons.push({
      code: ReasonCode.DEVICE_SHARED,
      category: 'DEVICE',
      points: deviceShare.floor - finalScore,
      description: `${deviceShare.accounts} accounts signed up from this browser`,
    })
    finalScore = deviceShare.floor
  }

  return { rawScore, finalScore, reasons, hasIdentityLinkage, hasDeviceLinkage }
}

/**
 * Minimum score implied by how many accounts share one device cookie.
 * Returns null below DEVICE_SHARE_STEP_UP_AT, so two accounts on a family laptop are unaffected.
 */
export function sharedBrowserFloor(
  signals: readonly SignalScore[],
): { accounts: number; floor: number } | null {
  let accounts = 0
  for (const sig of signals) {
    if (sig.signalType === 'device_cookie' && sig.linkable) {
      accounts = Math.max(accounts, sig.totalSharingCount)
    }
  }
  if (accounts >= DEVICE_SHARE_HOLD_AT) return { accounts, floor: TIER_THRESHOLDS.HOLD_MIN }
  if (accounts >= DEVICE_SHARE_STEP_UP_AT) return { accounts, floor: TIER_THRESHOLDS.STEP_UP_MIN }
  return null
}
