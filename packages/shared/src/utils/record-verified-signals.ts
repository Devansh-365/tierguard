/**
 * recordVerifiedSignals: post-verification signal ingestion.
 *
 * Called by adapters (OTP, Razorpay, Stripe, Better Auth) after a user has
 * successfully completed a verification step. It:
 *   1. Acquires advisory locks for hard signals in sorted order (deadlock prevention)
 *   2. Upserts the signals
 *   3. Runs the cluster union-find merge for any hard signals with co-sharers
 *   4. Enforces the cluster-cap rule: flags and freezes grants when exceeded
 *
 * Returns whether a merge happened and whether grants were frozen.
 */

import { HARD_SIGNAL_TYPES, SIGNAL_CATALOGUE_MAP } from '../constants/signals.js'
import type { DatabasePort, Tx } from '../ports/database.js'
import type { SignalType, UpsertSignalData } from '../types/signal.js'
import { stableId } from './normalize.js'

export interface VerifiedSignalInput {
  signalType: SignalType
  valueHash: string
  confidence?: number
  hmacKeyVersion: number
  linkable?: boolean
}

export interface RecordVerifiedSignalsParams {
  appId: string
  accountId: string
  signals: VerifiedSignalInput[]
  /** Cluster member cap. Exceeding it flags the cluster and freezes grants. */
  clusterCap: number
  db: DatabasePort
}

export interface RecordVerifiedSignalsResult {
  /** True if the account was merged into (or joined) a cluster. */
  merged: boolean
  /** True if grants were frozen because the cluster exceeded the cap. */
  frozen: boolean
  /** The resulting cluster id, or null if no cluster formed. */
  clusterId: string | null
}

export async function recordVerifiedSignals(
  params: RecordVerifiedSignalsParams,
): Promise<RecordVerifiedSignalsResult> {
  const { db, ...rest } = params
  return db.transaction((tx) => _recordVerifiedSignalsTx(tx, rest))
}

/** Inner function that runs inside an existing transaction. */
export async function _recordVerifiedSignalsTx(
  tx: Tx,
  params: Omit<RecordVerifiedSignalsParams, 'db'>,
): Promise<RecordVerifiedSignalsResult> {
  const { appId, accountId, signals, clusterCap } = params

  // Step 1: sort hard signals for advisory lock ordering (deadlock prevention)
  const hardSignals = signals.filter((s) => HARD_SIGNAL_TYPES.has(s.signalType))
  const hardSorted = [...hardSignals].sort((a, b) =>
    stableId(a.signalType, a.valueHash).localeCompare(stableId(b.signalType, b.valueHash)),
  )
  for (const sig of hardSorted) {
    await tx.locks.hardSignal(appId, stableId(sig.signalType, sig.valueHash))
  }

  // Step 2: upsert all signals and collect hard-signal co-sharers
  const hardCoSharers = new Map<
    string,
    { signalType: SignalType; coSharers: Array<{ accountId: string }> }
  >()

  for (const sig of signals) {
    const entry = SIGNAL_CATALOGUE_MAP.get(sig.signalType)
    const signalData: UpsertSignalData = {
      appId,
      accountId,
      signalType: sig.signalType,
      valueHash: sig.valueHash,
      valueMeta: null,
      confidence: sig.confidence ?? entry?.confidence ?? 0.5,
      linkTier: entry?.linkTier ?? 'hard',
      source: 'builtin',
      linkable: sig.linkable ?? entry?.linkable ?? true,
      hmacKeyVersion: sig.hmacKeyVersion,
    }
    await tx.signals.upsert(signalData)

    if (HARD_SIGNAL_TYPES.has(sig.signalType) && signalData.linkable) {
      const fanOutCap = entry?.fanOutCap ?? 20
      const coSharers = await tx.signals.findCoSharing(
        appId,
        sig.signalType,
        sig.valueHash,
        fanOutCap + 1,
      )
      const others = coSharers.filter((s) => s.accountId !== accountId)
      if (others.length > 0) {
        hardCoSharers.set(sig.valueHash, { signalType: sig.signalType, coSharers: others })
      }
    }
  }

  // Step 3: cluster union-find for hard signals with co-sharers
  let merged = false
  const account = await tx.accounts.getById(accountId)
  if (!account) {
    return { merged: false, frozen: false, clusterId: null }
  }

  let currentClusterId = account.clusterId

  for (const { signalType: triggerSignal, coSharers } of hardCoSharers.values()) {
    for (const coSharer of coSharers) {
      const coSharerAccount = await tx.accounts.getById(coSharer.accountId)
      if (!coSharerAccount) continue

      // Refresh current account's clusterId in case it changed in a prior loop iteration
      const currentAccount = await tx.accounts.getById(accountId)
      currentClusterId = currentAccount?.clusterId ?? currentClusterId

      const coSharerClusterId = coSharerAccount.clusterId

      if (!currentClusterId && !coSharerClusterId) {
        const accCluster = await tx.clusters.create(appId)
        await tx.accounts.updateCluster(accountId, accCluster.id)
        const csCluster = await tx.clusters.create(appId)
        await tx.accounts.updateCluster(coSharer.accountId, csCluster.id)
        await tx.clusters.merge(csCluster.id, accCluster.id, appId, triggerSignal)
        currentClusterId = accCluster.id
        merged = true
      } else if (!currentClusterId && coSharerClusterId) {
        const accCluster = await tx.clusters.create(appId)
        await tx.accounts.updateCluster(accountId, accCluster.id)
        await tx.clusters.merge(accCluster.id, coSharerClusterId, appId, triggerSignal)
        currentClusterId = coSharerClusterId
        merged = true
      } else if (currentClusterId && !coSharerClusterId) {
        const csCluster = await tx.clusters.create(appId)
        await tx.accounts.updateCluster(coSharer.accountId, csCluster.id)
        await tx.clusters.merge(csCluster.id, currentClusterId, appId, triggerSignal)
        merged = true
      } else if (currentClusterId && coSharerClusterId && currentClusterId !== coSharerClusterId) {
        const clusterA = await tx.clusters.getById(currentClusterId)
        const clusterB = await tx.clusters.getById(coSharerClusterId)
        if (!clusterA || !clusterB) continue

        const [fromId, intoId] =
          clusterA.memberCount >= clusterB.memberCount
            ? [coSharerClusterId, currentClusterId]
            : [currentClusterId, coSharerClusterId]

        await tx.clusters.merge(fromId, intoId, appId, triggerSignal)
        currentClusterId = intoId
        merged = true
      }
    }
  }

  // Step 4: cluster cap rule
  let frozen = false
  if (currentClusterId) {
    const finalCluster = await tx.clusters.getById(currentClusterId)
    if (finalCluster && finalCluster.memberCount > clusterCap) {
      await tx.clusters.updateStatus(currentClusterId, 'flagged')
      await tx.grants.freezeForCluster(currentClusterId, appId)
      frozen = true
    }
  }

  return { merged, frozen, clusterId: currentClusterId ?? null }
}
