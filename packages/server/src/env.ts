/**
 * Reads the API keys for the standalone server from environment variables.
 * Kept apart from bin.ts so it can be tested without starting a server.
 */

export function parseApiKeys(raw: string): { read: string[]; write: string[] } {
  try {
    const parsed = JSON.parse(raw) as unknown
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      'read' in parsed &&
      'write' in parsed &&
      Array.isArray((parsed as Record<string, unknown>)['read']) &&
      Array.isArray((parsed as Record<string, unknown>)['write'])
    ) {
      return parsed as { read: string[]; write: string[] }
    }
  } catch {
    // fall through to error
  }
  console.error('Error: TIERGUARD_API_KEYS must be JSON: {"read":["key1"],"write":["key2"]}')
  process.exit(1)
}

const MIN_KEY_LENGTH = 16

/**
 * API keys come from TIERGUARD_API_KEYS (JSON lists), from TIERGUARD_READ_KEY and
 * TIERGUARD_WRITE_KEY (one key each), or from both, merged. Deploy buttons can only
 * generate plain random strings, which is why the single-key form exists.
 */
export function resolveApiKeys(env: NodeJS.ProcessEnv): { read: string[]; write: string[] } {
  const read: string[] = []
  const write: string[] = []
  const json = env['TIERGUARD_API_KEYS']
  if (json) {
    const parsed = parseApiKeys(json)
    read.push(...parsed.read)
    write.push(...parsed.write)
  }
  const readKey = env['TIERGUARD_READ_KEY']?.trim()
  const writeKey = env['TIERGUARD_WRITE_KEY']?.trim()
  for (const [name, key] of [
    ['TIERGUARD_READ_KEY', readKey],
    ['TIERGUARD_WRITE_KEY', writeKey],
  ] as const) {
    if (key !== undefined && key.length > 0 && key.length < MIN_KEY_LENGTH) {
      console.error(`Error: ${name} must be at least ${MIN_KEY_LENGTH} characters`)
      process.exit(1)
    }
  }
  if (readKey) read.push(readKey)
  if (writeKey) write.push(writeKey)
  if (read.length === 0 && write.length === 0) {
    console.error('Error: set TIERGUARD_API_KEYS, or TIERGUARD_READ_KEY and TIERGUARD_WRITE_KEY')
    process.exit(1)
  }
  return { read, write }
}
