/**
 * The first-party device cookie every server-side adapter sets and reads.
 *
 * It is an opaque random ID, set HttpOnly by your server on the sign-up response, so the
 * browser SDK never touches it. Accounts that share it were opened from one browser profile,
 * which tierguard treats as a grouping clue (see DEVICE_SHARE_STEP_UP_AT).
 *
 * No Node-only imports: uses the Web Crypto API available in Node 19+, edge runtimes and browsers.
 */

export const DEVICE_COOKIE_NAME = 'tg_device'

/** One year. */
export const DEVICE_COOKIE_MAX_AGE_SECONDS = 365 * 24 * 3600

const VALID_ID = /^[A-Za-z0-9_-]{8,128}$/

/** Read the device ID from a raw Cookie header. Returns null when absent or malformed. */
export function readDeviceCookie(cookieHeader: string | null | undefined): string | null {
  if (!cookieHeader) return null
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=')
    if (eq === -1) continue
    if (part.slice(0, eq).trim() !== DEVICE_COOKIE_NAME) continue
    const value = part.slice(eq + 1).trim()
    return VALID_ID.test(value) ? value : null
  }
  return null
}

/** A fresh random device ID (32 hex characters). */
export function mintDeviceId(): string {
  const bytes = new Uint8Array(16)
  globalThis.crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

/**
 * Build the Set-Cookie header value. `secure` defaults to true; pass false only for plain
 * http://localhost development, where browsers drop Secure cookies.
 */
export function buildDeviceCookieHeader(
  deviceId: string,
  options: { secure?: boolean } = {},
): string {
  const parts = [
    `${DEVICE_COOKIE_NAME}=${deviceId}`,
    `Max-Age=${DEVICE_COOKIE_MAX_AGE_SECONDS}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
  ]
  if (options.secure !== false) parts.push('Secure')
  return parts.join('; ')
}

/**
 * For app middleware: return the browser's device ID, minting a new one when it has none.
 * `setCookieHeader` is the Set-Cookie value to send when an ID was minted, otherwise null.
 */
export function readOrMintDeviceCookie(
  cookieHeader: string | null | undefined,
  options: { secure?: boolean } = {},
): { deviceId: string; setCookieHeader: string | null } {
  const existing = readDeviceCookie(cookieHeader)
  if (existing != null) return { deviceId: existing, setCookieHeader: null }
  const deviceId = mintDeviceId()
  return { deviceId, setCookieHeader: buildDeviceCookieHeader(deviceId, options) }
}
