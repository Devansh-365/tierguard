import type { EvaluateInput, RawSignalInput, SignalType } from '@freemium-guard/shared'
import {
  ipv6Prefix64,
  normalizeEmail,
  normalizePhone,
  SIGNAL_CATALOGUE_MAP,
} from '@freemium-guard/shared'

/**
 * Build RawSignalInput[] from EvaluateInput using built-in signal extraction.
 *
 * Handles: email_norm, phone, ip, ip_v6_64, ua_hash, oauth_sub.
 * Browser SDK signals (device_cookie, fingerprint) come from browserPayload.
 * Additional signals from SignalSource adapters are merged separately in evaluate().
 */
export function buildBuiltinSignals(input: EvaluateInput): RawSignalInput[] {
  const signals: RawSignalInput[] = []

  // email_norm (hard)
  if (input.email) {
    const norm = normalizeEmail(input.email)
    if (norm) {
      signals.push(catalogueEntry('email_norm', norm))
    }
  }

  // phone (hard) - normalize to E.164
  if (input.phone) {
    const norm = normalizePhone(input.phone)
    if (norm) {
      signals.push(catalogueEntry('phone', norm))
    }
  }

  // oauth_sub (hard) - prefix with provider to avoid cross-provider collisions
  if (input.providerSub && input.provider) {
    signals.push(catalogueEntry('oauth_sub', `${input.provider}:${input.providerSub}`))
  }

  // ip (soft) + ip_v6_64 (soft)
  if (input.ipAddress) {
    signals.push(catalogueEntry('ip', input.ipAddress))
    const prefix = ipv6Prefix64(input.ipAddress)
    if (prefix) {
      signals.push(catalogueEntry('ip_v6_64', prefix))
    }
  }

  // ua_hash (soft)
  if (input.userAgent) {
    signals.push(catalogueEntry('ua_hash', input.userAgent))
  }

  // Browser SDK payload: device_cookie (soft) and fingerprint (soft)
  if (input.browserPayload) {
    const p = input.browserPayload
    if (typeof p['deviceCookie'] === 'string' && p['deviceCookie']) {
      signals.push(catalogueEntry('device_cookie', p['deviceCookie']))
    }
    // The browser SDK and the auth adapters send `fingerprintHash`; older callers send `fingerprint`.
    const fingerprint = p['fingerprintHash'] ?? p['fingerprint']
    if (typeof fingerprint === 'string' && fingerprint) {
      signals.push(catalogueEntry('fingerprint', fingerprint))
    }
  }

  return signals
}

/** Build a RawSignalInput for a known signal type from the catalogue defaults. */
function catalogueEntry(signalType: SignalType, rawValue: string): RawSignalInput {
  const entry = SIGNAL_CATALOGUE_MAP.get(signalType)
  return {
    signalType,
    rawValue,
    confidence: entry?.confidence ?? 0.5,
    linkTier: entry?.linkTier ?? 'soft',
    source: 'builtin',
    linkable: entry?.linkable ?? true,
  }
}
