/**
 * API key authentication middleware.
 *
 * Uses node:crypto timingSafeEqual to prevent timing attacks.
 * Separate read and write key sets follow the principle of least privilege.
 */

import { timingSafeEqual } from 'node:crypto'
import type { Context, MiddlewareHandler } from 'hono'
import { authError, forbiddenError } from './error.js'

/**
 * Constant-time string equality check using timingSafeEqual.
 * Pads both inputs to the same length to prevent length-based timing leaks.
 */
function constantTimeEqual(a: string, b: string): boolean {
  const len = Math.max(a.length, b.length)
  const bufA = Buffer.alloc(len)
  const bufB = Buffer.alloc(len)
  bufA.write(a, 'utf8')
  bufB.write(b, 'utf8')
  // timingSafeEqual checks byte equality in constant time.
  // The length equality check comes after to avoid short-circuiting.
  const bytesEqual = timingSafeEqual(bufA, bufB)
  return a.length === b.length && bytesEqual
}

function extractBearer(c: Context): string | null {
  const header = c.req.header('Authorization') ?? ''
  if (!header.startsWith('Bearer ')) return null
  const token = header.slice(7).trim()
  return token.length > 0 ? token : null
}

function matchesAny(token: string, keys: readonly string[]): boolean {
  let matched = false
  // Always iterate all keys to prevent timing attacks based on early return.
  for (const key of keys) {
    if (constantTimeEqual(token, key)) matched = true
  }
  return matched
}

/**
 * Middleware: requires a valid read key OR write key.
 * Read keys are for non-mutating operations.
 * Write keys also satisfy this check (they are a superset of read access).
 */
export function requireRead(
  readKeys: readonly string[],
  writeKeys: readonly string[],
): MiddlewareHandler {
  return async (c: Context, next) => {
    const token = extractBearer(c)
    if (token === null) return authError(c)
    const ok = matchesAny(token, readKeys) || matchesAny(token, writeKeys)
    if (!ok) return authError(c)
    await next()
  }
}

/**
 * Middleware: requires a valid write key.
 * Write keys are required for mutating operations (split, unfreeze, resolve, sweep).
 */
export function requireWrite(writeKeys: readonly string[]): MiddlewareHandler {
  return async (c: Context, next) => {
    const token = extractBearer(c)
    if (token === null) return authError(c)
    const ok = matchesAny(token, writeKeys)
    if (!ok) return forbiddenError(c)
    await next()
  }
}
