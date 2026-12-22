import { describe, expect, it } from 'vitest'
import { buildBuiltinSignals } from './build-signals.js'

describe('buildBuiltinSignals browser payload', () => {
  const base = { appId: 'app', externalId: 'user-1' }

  it('records the device fingerprint sent as fingerprintHash (browser SDK and auth adapters)', () => {
    const signals = buildBuiltinSignals({ ...base, browserPayload: { fingerprintHash: 'fp-abc' } })
    expect(signals.find((s) => s.signalType === 'fingerprint')?.rawValue).toBe('fp-abc')
  })

  it('still accepts the older fingerprint field', () => {
    const signals = buildBuiltinSignals({ ...base, browserPayload: { fingerprint: 'fp-old' } })
    expect(signals.find((s) => s.signalType === 'fingerprint')?.rawValue).toBe('fp-old')
  })
})
