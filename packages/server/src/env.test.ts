import { afterEach, describe, expect, it, vi } from 'vitest'
import { resolveApiKeys } from './env.js'

const exit = vi.spyOn(process, 'exit').mockImplementation((() => {
  throw new Error('exit')
}) as never)
vi.spyOn(console, 'error').mockImplementation(() => {})

afterEach(() => exit.mockClear())

const READ = 'r'.repeat(24)
const WRITE = 'w'.repeat(24)

describe('resolveApiKeys', () => {
  it('reads the JSON form', () => {
    expect(
      resolveApiKeys({ TIERGUARD_API_KEYS: JSON.stringify({ read: [READ], write: [WRITE] }) }),
    ).toEqual({ read: [READ], write: [WRITE] })
  })

  it('reads the two single keys that deploy buttons generate', () => {
    expect(resolveApiKeys({ TIERGUARD_READ_KEY: READ, TIERGUARD_WRITE_KEY: WRITE })).toEqual({
      read: [READ],
      write: [WRITE],
    })
  })

  it('merges both forms', () => {
    const keys = resolveApiKeys({
      TIERGUARD_API_KEYS: JSON.stringify({ read: ['a'.repeat(20)], write: [] }),
      TIERGUARD_READ_KEY: READ,
    })
    expect(keys.read).toEqual(['a'.repeat(20), READ])
    expect(keys.write).toEqual([])
  })

  it('exits when no key is set', () => {
    expect(() => resolveApiKeys({})).toThrow('exit')
    expect(exit).toHaveBeenCalledWith(1)
  })

  it('exits on a single key that is too short to be safe', () => {
    expect(() => resolveApiKeys({ TIERGUARD_READ_KEY: 'short' })).toThrow('exit')
  })

  it('exits on malformed JSON', () => {
    expect(() => resolveApiKeys({ TIERGUARD_API_KEYS: '{not json' })).toThrow('exit')
  })
})
