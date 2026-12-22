import type { DecisionReason, SignalType, Tx } from '@freemium-guard/shared'
import { HARD_SIGNAL_TYPES, ReasonCode } from '@freemium-guard/shared'

export interface HashedSignal {
  signalType: SignalType
  valueHash: string
}

export interface BurstCheckResult {
  fired: boolean
  triggeringSignalType: SignalType | null
  reason: DecisionReason | null
}

/**
 * CR3: Burst rate limit check.
 *
 * Before acquiring any advisory lock, count how many recent signups share the
 * same hard-signal value within the burst window. If the count exceeds the
 * threshold, short-circuit the evaluation and return hold without locking.
 *
 * This runs INSIDE the transaction so the count is consistent, but it uses
 * only a fast indexed read (no advisory lock).
 */
export async function checkBurst(
  tx: Tx,
  appId: string,
  hashedSignals: HashedSignal[],
  limit: number,
  windowSeconds: number,
): Promise<BurstCheckResult> {
  const hardSignals = hashedSignals.filter((s) => HARD_SIGNAL_TYPES.has(s.signalType))
  if (hardSignals.length === 0) return { fired: false, triggeringSignalType: null, reason: null }

  // Single round trip for all hard signals instead of one per signal.
  const counts = await tx.signals.countBurstMany(appId, hardSignals, windowSeconds)

  for (const sig of hardSignals) {
    const count = counts.get(`${sig.signalType}:${sig.valueHash}`) ?? 0
    if (count >= limit) {
      return {
        fired: true,
        triggeringSignalType: sig.signalType,
        reason: {
          code: ReasonCode.BURST_RATE_LIMIT,
          category: 'SYSTEM',
          points: 0,
          description: `Burst rate limit reached: ${count} signups sharing the same ${sig.signalType} in ${windowSeconds}s`,
        },
      }
    }
  }

  return { fired: false, triggeringSignalType: null, reason: null }
}
