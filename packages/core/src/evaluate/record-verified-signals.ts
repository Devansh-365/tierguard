/**
 * Re-export recordVerifiedSignals from @freemium-guard/shared for use by the
 * core facade. The core facade wraps it to inject config.scoring.clusterCap.
 */
export type {
  RecordVerifiedSignalsParams,
  RecordVerifiedSignalsResult,
  VerifiedSignalInput,
} from '@freemium-guard/shared'
export { recordVerifiedSignals } from '@freemium-guard/shared'
