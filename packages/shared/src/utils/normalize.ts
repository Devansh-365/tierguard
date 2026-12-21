/**
 * Pure normalization utilities shared across all packages.
 * No external dependencies - only standard JavaScript built-ins.
 */

/**
 * Normalize an email address per Gmail dot+plus rules (section 3.11).
 *
 * Rules applied:
 * 1. Lowercase the entire address.
 * 2. For gmail.com and googlemail.com: strip dots from local part, strip +alias.
 * 3. Alias googlemail.com -> gmail.com.
 *
 * Returns null if the input is not a valid email address.
 *
 * @example
 *   normalizeEmail('John.Doe+test@Gmail.com') // 'johndoe@gmail.com'
 *   normalizeEmail('john.doe@googlemail.com') // 'johndoe@gmail.com'
 *   normalizeEmail('user+foo@example.com')    // 'user@example.com' (non-gmail: strip plus only)
 */
export function normalizeEmail(email: string): string | null {
  if (!email || typeof email !== 'string') return null

  const trimmed = email.trim().toLowerCase()
  const atIndex = trimmed.lastIndexOf('@')
  if (atIndex <= 0 || atIndex === trimmed.length - 1) return null

  let local = trimmed.slice(0, atIndex)
  let domain = trimmed.slice(atIndex + 1)

  // Canonicalize googlemail.com to gmail.com
  if (domain === 'googlemail.com') domain = 'gmail.com'

  const isGmail = domain === 'gmail.com'

  if (isGmail) {
    // Remove dots from local part
    local = local.replace(/\./g, '')
  }

  // Strip plus alias for all providers (common practice)
  const plusIndex = local.indexOf('+')
  if (plusIndex > 0) {
    local = local.slice(0, plusIndex)
  }

  if (!local || !domain) return null

  return `${local}@${domain}`
}

/**
 * Normalize a phone number to E.164 format.
 *
 * Rules:
 * 1. Strip all non-digit characters except a leading +.
 * 2. If the number starts with 0, treat as local Indian number and prepend +91.
 * 3. If the number has no country code (10 digits, no +), apply defaultCountryCode.
 * 4. If already starts with +, treat as E.164.
 *
 * Returns null if the result is not a plausible E.164 number (7-15 digits after +).
 *
 * @param phone - Raw phone number string
 * @param defaultCountryCode - Default country code to prepend (without +). Default: '91' (India).
 *
 * @example
 *   normalizePhone('9876543210')        // '+919876543210'
 *   normalizePhone('+19876543210')      // '+19876543210'
 *   normalizePhone('09876543210', '91') // '+919876543210'
 */
export function normalizePhone(phone: string, defaultCountryCode = '91'): string | null {
  if (!phone || typeof phone !== 'string') return null

  const trimmed = phone.trim()
  if (!trimmed) return null

  // Strip everything except digits and leading +
  const hasLeadingPlus = trimmed.startsWith('+')
  const digits = trimmed.replace(/\D/g, '')

  if (!digits) return null

  let e164Digits: string

  if (hasLeadingPlus) {
    // Already has country code
    e164Digits = digits
  } else if (digits.startsWith('0')) {
    // Local format with leading zero: strip zero, add default country code
    e164Digits = defaultCountryCode + digits.slice(1)
  } else if (digits.length === 10) {
    // 10-digit local number: add default country code
    e164Digits = defaultCountryCode + digits
  } else {
    // Assume already has country code (no leading +)
    e164Digits = digits
  }

  // E.164: 7-15 digits after country code (total 7-15 without the +)
  if (e164Digits.length < 7 || e164Digits.length > 15) return null

  return `+${e164Digits}`
}

/**
 * Extract the /64 prefix from an IPv6 address for network-level grouping.
 *
 * Returns null if the input is not a valid IPv6 address.
 *
 * @example
 *   ipv6Prefix64('2001:db8:85a3::8a2e:370:7334') // '2001:db8:85a3:0'
 */
export function ipv6Prefix64(addr: string): string | null {
  if (!addr || typeof addr !== 'string') return null

  const trimmed = addr.trim().toLowerCase()

  // Expand :: shorthand by splitting on ::
  let groups: string[]

  if (trimmed.includes('::')) {
    const [left, right] = trimmed.split('::') as [string, string]
    const leftGroups = left ? left.split(':') : []
    const rightGroups = right ? right.split(':') : []
    const fillCount = 8 - leftGroups.length - rightGroups.length
    if (fillCount < 0) return null
    const fill = Array(fillCount).fill('0')
    groups = [...leftGroups, ...fill, ...rightGroups]
  } else {
    groups = trimmed.split(':')
  }

  if (groups.length !== 8) return null

  // Validate each group is a valid hex 0-ffff
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(g ?? '')) return null
  }

  // Take the first 4 groups (64-bit prefix)
  const prefix = groups.slice(0, 4).map((g) => parseInt(g ?? '0', 16).toString(16))
  return prefix.join(':')
}

/**
 * Generate a stable identifier by combining appId and a value with a separator.
 * Used for advisory lock hashes and stable test IDs.
 *
 * @example
 *   stableId('myapp', 'email_norm', 'abc123') // 'myapp:email_norm:abc123'
 */
export function stableId(...parts: string[]): string {
  return parts.join(':')
}
