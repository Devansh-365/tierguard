/**
 * Consistent error response helpers for the HTTP API.
 *
 * Every error uses the shape:
 *   { "error": { "code": "...", "message": "...", "details": [...] } }
 *
 * "code" values align with ErrorCode from @freemium-guard/shared where possible.
 */

import type { Context } from 'hono'
import type { ZodError } from 'zod'

export interface ApiError {
  error: {
    code: string
    message: string
    details?: unknown[]
  }
}

type JsonStatusCode = 400 | 401 | 403 | 404 | 409 | 422 | 500

function errorJson(
  c: Context,
  status: JsonStatusCode,
  code: string,
  message: string,
  details?: unknown[],
): Response {
  const body: ApiError = details
    ? { error: { code, message, details } }
    : { error: { code, message } }
  return c.json(body, status)
}

/** 422 Validation Error from a ZodError. */
export function validationError(c: Context, err: ZodError): Response {
  return errorJson(c, 422, 'VALIDATION_ERROR', 'Request body validation failed', err.issues)
}

/** 401 Unauthorized: missing or invalid Bearer token. */
export function authError(c: Context): Response {
  return errorJson(c, 401, 'UNAUTHORIZED', 'Missing or invalid API key')
}

/** 403 Forbidden: a write key is required for this operation. */
export function forbiddenError(c: Context): Response {
  return errorJson(c, 403, 'FORBIDDEN', 'Write API key required for this operation')
}

/** 404 Not Found. */
export function notFoundError(c: Context, resource: string): Response {
  return errorJson(c, 404, 'NOT_FOUND', `${resource} not found`)
}

/** 500 Internal Server Error from an unknown Error. */
export function internalError(c: Context, err: unknown): Response {
  // Log the real error on the server. Callers get a generic message so database
  // details (schema, table and constraint names) never leave the process.
  console.error('[freemium-guard/server] internal error', err)
  return errorJson(c, 500, 'INTERNAL_ERROR', 'An unexpected error occurred')
}

/** 400 Bad Request with a custom code and message. */
export function badRequestError(c: Context, code: string, message: string): Response {
  return errorJson(c, 400, code, message)
}
