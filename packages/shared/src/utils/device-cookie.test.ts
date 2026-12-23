import { describe, expect, it } from 'vitest'
import {
  buildDeviceCookieHeader,
  DEVICE_COOKIE_NAME,
  mintDeviceId,
  readDeviceCookie,
  readOrMintDeviceCookie,
} from './device-cookie.js'

describe('device cookie', () => {
  it('reads the device ID among other cookies', () => {
    expect(readDeviceCookie(`theme=dark; ${DEVICE_COOKIE_NAME}=abc123def456; sid=x`)).toBe(
      'abc123def456',
    )
  })

  it('returns null when absent, empty or malformed', () => {
    expect(readDeviceCookie(null)).toBeNull()
    expect(readDeviceCookie('theme=dark')).toBeNull()
    expect(readDeviceCookie(`${DEVICE_COOKIE_NAME}=`)).toBeNull()
    expect(readDeviceCookie(`${DEVICE_COOKIE_NAME}=<script>`)).toBeNull()
  })

  it('mints distinct 32-character hex IDs that read back', () => {
    const a = mintDeviceId()
    expect(a).toMatch(/^[a-f0-9]{32}$/)
    expect(mintDeviceId()).not.toBe(a)
    expect(readDeviceCookie(`${DEVICE_COOKIE_NAME}=${a}`)).toBe(a)
  })

  it('builds an HttpOnly, SameSite=Lax, Secure cookie', () => {
    const header = buildDeviceCookieHeader('abc123def456')
    expect(header).toContain(`${DEVICE_COOKIE_NAME}=abc123def456`)
    expect(header).toContain('HttpOnly')
    expect(header).toContain('SameSite=Lax')
    expect(header).toContain('Secure')
    expect(buildDeviceCookieHeader('abc123def456', { secure: false })).not.toContain('Secure')
  })

  it('readOrMintDeviceCookie returns an existing ID or mints one with its Set-Cookie', () => {
    expect(readOrMintDeviceCookie(`${DEVICE_COOKIE_NAME}=abc123def456`)).toEqual({
      deviceId: 'abc123def456',
      setCookieHeader: null,
    })
    const minted = readOrMintDeviceCookie(null)
    expect(minted.deviceId).toMatch(/^[a-f0-9]{32}$/)
    expect(minted.setCookieHeader).toContain(`${DEVICE_COOKIE_NAME}=${minted.deviceId}`)
  })
})
