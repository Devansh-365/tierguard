import { describe, expect, it } from 'vitest'
import { ipv6Prefix64, normalizeEmail, normalizePhone, stableId } from './normalize.js'

describe('normalizeEmail', () => {
  it('lowercases the address', () => {
    expect(normalizeEmail('USER@EXAMPLE.COM')).toBe('user@example.com')
  })

  it('strips gmail dots from local part', () => {
    expect(normalizeEmail('j.o.h.n@gmail.com')).toBe('john@gmail.com')
  })

  it('strips gmail plus alias', () => {
    expect(normalizeEmail('john+test@gmail.com')).toBe('john@gmail.com')
  })

  it('combines dot stripping and plus stripping for gmail', () => {
    expect(normalizeEmail('j.o.h.n+spam@gmail.com')).toBe('john@gmail.com')
  })

  it('normalizes googlemail.com to gmail.com', () => {
    expect(normalizeEmail('john.doe@googlemail.com')).toBe('johndoe@gmail.com')
  })

  it('strips plus alias for non-gmail', () => {
    expect(normalizeEmail('user+foo@example.com')).toBe('user@example.com')
  })

  it('does NOT strip dots for non-gmail domains', () => {
    expect(normalizeEmail('j.o.h.n@example.com')).toBe('j.o.h.n@example.com')
  })

  it('returns null for invalid input', () => {
    expect(normalizeEmail('')).toBeNull()
    expect(normalizeEmail('notanemail')).toBeNull()
    expect(normalizeEmail('@example.com')).toBeNull()
  })

  it('handles leading/trailing whitespace', () => {
    expect(normalizeEmail('  user@example.com  ')).toBe('user@example.com')
  })
})

describe('normalizePhone', () => {
  it('adds +91 to 10-digit Indian number', () => {
    expect(normalizePhone('9876543210')).toBe('+919876543210')
  })

  it('strips leading 0 and adds country code', () => {
    expect(normalizePhone('09876543210', '91')).toBe('+919876543210')
  })

  it('preserves existing +country code', () => {
    expect(normalizePhone('+19876543210')).toBe('+19876543210')
  })

  it('strips spaces and hyphens', () => {
    expect(normalizePhone('987 654 3210', '91')).toBe('+919876543210')
  })

  it('returns null for empty input', () => {
    expect(normalizePhone('')).toBeNull()
    expect(normalizePhone('   ')).toBeNull()
  })

  it('returns null for too-short numbers', () => {
    expect(normalizePhone('123')).toBeNull()
  })

  it('uses custom defaultCountryCode', () => {
    expect(normalizePhone('2025551234', '1')).toBe('+12025551234')
  })
})

describe('ipv6Prefix64', () => {
  it('extracts /64 prefix from full IPv6 address', () => {
    expect(ipv6Prefix64('2001:0db8:85a3:0000:0000:8a2e:0370:7334')).toBe('2001:db8:85a3:0')
  })

  it('handles :: shorthand', () => {
    expect(ipv6Prefix64('2001:db8::')).toBe('2001:db8:0:0')
  })

  it('handles loopback', () => {
    expect(ipv6Prefix64('::1')).toBe('0:0:0:0')
  })

  it('returns null for invalid input', () => {
    expect(ipv6Prefix64('')).toBeNull()
    expect(ipv6Prefix64('not-an-ip')).toBeNull()
    expect(ipv6Prefix64('192.168.1.1')).toBeNull()
  })
})

describe('stableId', () => {
  it('joins parts with colon', () => {
    expect(stableId('app', 'signal', 'hash')).toBe('app:signal:hash')
  })

  it('handles single part', () => {
    expect(stableId('single')).toBe('single')
  })
})
