import type {
  CreditPolicyEngine,
  DatabasePort,
  DecisionResponse,
  EvaluateInput,
  FreemiumGuardConfig,
  HashingPort,
  SignalSourcePort,
} from '@freemium-guard/shared'
import type { VerifyChallengeResult } from './challenge/tokens.js'
import { issueChallenge, verifyChallenge } from './challenge/tokens.js'
import type { SplitClusterResult } from './cluster/index.js'
import { recheckMerges, splitCluster } from './cluster/index.js'
import type {
  RecordVerifiedSignalsResult,
  VerifiedSignalInput,
} from './evaluate/record-verified-signals.js'
import { recordVerifiedSignals as _recordVerifiedSignals } from './evaluate/record-verified-signals.js'
import { evaluateSinglePhase } from './evaluate/single-phase.js'
import { runPhase2 as _runPhase2, evaluateTwoPhase } from './evaluate/two-phase.js'

/** Public interface returned by createFreemiumGuard(). */
export interface FreemiumGuardInstance {
  /**
   * Evaluate a signup or login event.
   *
   * Single-phase by default (all work in one transaction).
   * Set config.twoPhase = true for async enrichment via the queue.
   */
  evaluate(input: EvaluateInput): Promise<DecisionResponse>

  /**
   * Issue a server-signed challenge token for anti-tamper verification.
   * The browser SDK embeds this in the signup payload.
   */
  issueChallenge(appId: string): Promise<string>

  /**
   * Verify a challenge token from the browser SDK.
   * Marks it consumed on success (single-use).
   */
  verifyChallenge(token: string, appId: string): Promise<VerifyChallengeResult>

  /**
   * Emergency cluster split (CR2).
   *
   * Removes accountIds from their current cluster into a new one.
   * Re-scores the moved accounts and unfreezes their grants if the new
   * cluster is clean.
   */
  splitCluster(clusterId: string, accountIds: string[]): Promise<SplitClusterResult>

  /**
   * CR2: Re-check fresh cluster merges (< 15 minutes old).
   * Called by the reconciler/sweep to validate recent merges.
   * Returns the number of merge log entries processed.
   */
  recheckMerges(minutesThreshold?: number): Promise<number>

  /**
   * Record verified hard signals (phone, card fingerprint, OAuth sub) after
   * a user completes a verification step.
   *
   * Runs advisory-locked signal upsert, cluster union-find merge, and
   * farm-detection enforcement in a single transaction. When a merge occurs
   * (two accounts share a hard signal), all cluster members except the oldest
   * have their unused credits frozen immediately. A late_signal decision is
   * recorded for the joining account. The cluster-cap rule still applies on top.
   *
   * Use this from adapters (OTP, Razorpay, Stripe, Better Auth) instead of
   * calling tx.signals.upsert directly.
   */
  recordVerifiedSignals(params: {
    appId: string
    accountId: string
    signals: VerifiedSignalInput[]
  }): Promise<RecordVerifiedSignalsResult>
}

export interface CreateFreemiumGuardOptions {
  config: FreemiumGuardConfig
  db: DatabasePort
  creditPolicy: CreditPolicyEngine
  hasher: HashingPort
  signalSources?: SignalSourcePort[]
}

/**
 * Create a FreemiumGuard instance.
 *
 * The returned object is the primary API surface for host applications.
 * All options are bound at construction time; none are passed per-call.
 *
 * @example
 * ```typescript
 * const fg = createFreemiumGuard({ config, db, creditPolicy, hasher })
 * const decision = await fg.evaluate({ appId: 'myapp', externalId: userId, email })
 * ```
 */
export function createFreemiumGuard(options: CreateFreemiumGuardOptions): FreemiumGuardInstance {
  const { config, db, creditPolicy, hasher, signalSources } = options

  return {
    async evaluate(input: EvaluateInput): Promise<DecisionResponse> {
      const evaluateOptions = { config, db, creditPolicy, hasher, signalSources }
      if (config.twoPhase) {
        return evaluateTwoPhase(input, evaluateOptions)
      }
      return evaluateSinglePhase(input, evaluateOptions)
    },

    async issueChallenge(appId: string): Promise<string> {
      return issueChallenge(appId, { db, hmacSecret: config.hmacSecret })
    },

    async verifyChallenge(token: string, appId: string): Promise<VerifyChallengeResult> {
      return verifyChallenge(token, appId, { db, hmacSecret: config.hmacSecret })
    },

    async splitCluster(clusterId: string, accountIds: string[]): Promise<SplitClusterResult> {
      return splitCluster(clusterId, accountIds, { config, db, hasher })
    },

    async recheckMerges(minutesThreshold?: number): Promise<number> {
      return recheckMerges({ config, db, minutesThreshold })
    },

    async recordVerifiedSignals(params: {
      appId: string
      accountId: string
      signals: VerifiedSignalInput[]
    }): Promise<RecordVerifiedSignalsResult> {
      return _recordVerifiedSignals({
        ...params,
        clusterCap: config.scoring.clusterCap,
        mode: config.mode,
        db,
      })
    },
  }
}

/**
 * Phase 2 handler for the queue worker (twoPhase: true only).
 *
 * This function is exported for the queue package to call when dequeuing
 * an `enrich_signals` job. It runs the full soft-signal scoring and updates
 * the account's precomputed score.
 *
 * @example
 * ```typescript
 * // In queue worker:
 * import { runPhase2 } from '@freemium-guard/core'
 * await runPhase2(job, { config, db, creditPolicy })
 * ```
 */
export { _runPhase2 as runPhase2 }
