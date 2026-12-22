/**
 * Types for verified-signal recording.
 *
 * The engine implementation lives in @freemium-guard/core (record-verified-signals.ts).
 * Adapters that need to pass signals to the guard inject a FreemiumGuardInstance
 * (or any object with a compatible recordVerifiedSignals method) and use
 * VerifiedSignalInput from this module to describe each signal.
 */

import type { SignalType } from '../types/signal.js'

export interface VerifiedSignalInput {
  signalType: SignalType
  valueHash: string
  confidence?: number
  hmacKeyVersion: number
  linkable?: boolean
}
