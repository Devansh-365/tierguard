import { createHmac } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import { _setWebhookClock, verifyStandardWebhookSignature } from './index.js'

const SECRET = `whsec_${Buffer.from('replay-test-secret-0123456789').toString('base64')}`

function sign(body: string, id: string, ts: number): string {
  const key = Buffer.from(SECRET.slice(6), 'base64')
  const mac = createHmac('sha256', key).update(`${id}.${ts}.`).update(body).digest('base64')
  return `v1,${mac}`
}

describe('webhook replay window', () => {
  const body = JSON.stringify({ user: { id: 'u_replay' } })
  const now = 1_800_000_000

  afterEach(() => _setWebhookClock())

  it('accepts a correctly signed message inside the 5 minute window', () => {
    _setWebhookClock(() => now)
    const ts = now - 120
    expect(
      verifyStandardWebhookSignature(body, 'msg_1', String(ts), sign(body, 'msg_1', ts), SECRET),
    ).toBe(true)
  })

  it('rejects a correctly signed message older than 5 minutes', () => {
    _setWebhookClock(() => now)
    const ts = now - 301
    expect(
      verifyStandardWebhookSignature(body, 'msg_1', String(ts), sign(body, 'msg_1', ts), SECRET),
    ).toBe(false)
  })

  it('rejects a correctly signed message dated more than 5 minutes in the future', () => {
    _setWebhookClock(() => now)
    const ts = now + 301
    expect(
      verifyStandardWebhookSignature(body, 'msg_1', String(ts), sign(body, 'msg_1', ts), SECRET),
    ).toBe(false)
  })

  it('rejects a non-numeric timestamp', () => {
    expect(verifyStandardWebhookSignature(body, 'msg_1', 'abc', 'v1,xyz', SECRET)).toBe(false)
  })
})
