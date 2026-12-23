/**
 * @tierguard/adapter-supabase
 *
 * Supabase Auth webhook adapter for tierguard.
 *
 * Verifies Standard Webhooks signatures using node:crypto (no external library).
 * Handles Supabase Auth webhook events for user creation.
 */

import { createHmac, timingSafeEqual } from 'node:crypto'
import type { TierguardInstance } from '@tierguard/core'
import type {
  AdapterOptions,
  AuthAdapterContract,
  DecisionResponse,
  EvaluateInput,
  SignalSourceContext,
} from '@tierguard/shared'
import {
  buildDeviceCookieHeader,
  DEVICE_COOKIE_NAME,
  mintDeviceId,
  readDeviceCookie,
} from '@tierguard/shared'

// ---------------------------------------------------------------------------
// Standard Webhooks signature verification (node:crypto, no external library)
// Spec: https://www.standardwebhooks.com/
// Signing string: {webhook-id}.{webhook-timestamp}.{body}  (UTF-8 bytes)
// HMAC-SHA256 with the base64-decoded secret
// Header format: "v1,{base64_signature}" (space-separated for multiple)
// ---------------------------------------------------------------------------

function decodeSecret(secret: string): Buffer {
  const stripped = secret.startsWith('whsec_') ? secret.slice(6) : secret
  return Buffer.from(stripped, 'base64')
}

/**
 * Verify a Standard Webhooks signature using node:crypto.
 *
 * @param rawBody - Raw request body as a string (do not parse before verifying)
 * @param msgId - Value of the webhook-id header
 * @param msgTimestamp - Value of the webhook-timestamp header (Unix seconds)
 * @param msgSignature - Value of the webhook-signature header ("v1,{base64}")
 * @param secret - Webhook signing secret (plain base64 or "whsec_" prefixed)
 */
/** Maximum age (and clock skew) accepted for a signed webhook, in seconds. */
export const WEBHOOK_TOLERANCE_SECONDS = 300

let nowSeconds = (): number => Math.floor(Date.now() / 1000)

/** Test hook: override the clock used for the replay window. Pass undefined to reset. */
export function _setWebhookClock(fn?: () => number): void {
  nowSeconds = fn ?? ((): number => Math.floor(Date.now() / 1000))
}

export function verifyStandardWebhookSignature(
  rawBody: string,
  msgId: string,
  msgTimestamp: string,
  msgSignature: string,
  secret: string,
): boolean {
  if (!msgId || !msgTimestamp || !msgSignature) return false
  // Reject messages outside the 5 minute tolerance window (Standard Webhooks spec)
  const ts = Number(msgTimestamp)
  if (!Number.isFinite(ts)) return false
  if (Math.abs(nowSeconds() - ts) > WEBHOOK_TOLERANCE_SECONDS) return false
  try {
    const key = decodeSecret(secret)
    // Signing string: concatenate prefix + body as bytes
    const prefix = `${msgId}.${msgTimestamp}.`
    const mac = createHmac('sha256', key).update(prefix).update(rawBody).digest('base64')
    const expected = `v1,${mac}`

    return msgSignature.split(' ').some((sig) => {
      try {
        const a = Buffer.from(sig)
        const b = Buffer.from(expected)
        return a.length === b.length && timingSafeEqual(a, b)
      } catch {
        return false
      }
    })
  } catch {
    return false
  }
}

// ---------------------------------------------------------------------------
// Supabase webhook payload types
// Supports both Database Webhook format and Auth Hook format.
// ---------------------------------------------------------------------------

interface SupabaseDbWebhookUser {
  id?: string
  email?: string
  phone?: string
  created_at?: string
  app_metadata?: Record<string, unknown>
  user_metadata?: Record<string, unknown>
}

interface SupabaseDbWebhookBody {
  /** Database webhook format: INSERT/UPDATE/DELETE */
  type?: string
  table?: string
  schema?: string
  record?: SupabaseDbWebhookUser
  old_record?: SupabaseDbWebhookUser | null
  /** Auth Hook format */
  event?: { action?: string; email?: string; user_id?: string }
  user?: SupabaseDbWebhookUser
}

/** HttpOnly cookie name used by the server to identify devices across signups. */
export { DEVICE_COOKIE_NAME }

/**
 * Read the existing device ID from a Cookie header, or mint a fresh one if absent.
 *
 * Call this in your sign-up route or Next.js middleware. Store the returned
 * deviceId in Supabase user_metadata as 'tg_device' at sign-up so the tierguard
 * webhook handler can read it.
 *
 * @returns deviceId - the existing or freshly minted device ID
 * @returns setCookieHeader - non-null only when a new ID was minted; append to
 *   your response as a Set-Cookie header
 */
export function readOrMintDeviceCookie(cookieHeader: string | null): {
  deviceId: string
  setCookieHeader: string | null
} {
  const existing = readDeviceCookie(cookieHeader)
  if (existing != null) return { deviceId: existing, setCookieHeader: null }
  const deviceId = mintDeviceId()
  return { deviceId, setCookieHeader: buildDeviceCookieHeader(deviceId) }
}

/** Options for createSupabaseAdapter. */
export interface SupabaseAdapterOptions extends AdapterOptions {
  /** Webhook signing secret from the Supabase dashboard. */
  webhookSecret: string
}

/** Supabase adapter instance. Implements AuthAdapterContract + exposes handler(). */
export interface SupabaseAdapter extends AuthAdapterContract {
  /**
   * HTTP handler for Supabase Auth webhook events.
   *
   * Mount this at your webhook endpoint, e.g.:
   * ```ts
   * // Next.js App Router
   * export const POST = tgAdapter.handler.bind(tgAdapter)
   *
   * // Express
   * app.post('/api/webhooks/auth', (req, res) => {
   *   const webRequest = new Request(url, { method: 'POST', headers: req.headers, body: rawBody })
   *   tgAdapter.handler(webRequest).then(r => res.status(r.status).json(...))
   * })
   * ```
   *
   * Returns:
   * - 200: allow (or shadow mode where decision is logged only)
   * - 401: invalid or missing signature
   * - 403: tierguard denied (enforce mode, deny or hold tier)
   * - 400: malformed JSON
   */
  handler(request: Request): Promise<Response>
}

/**
 * Create a Supabase Auth webhook adapter for tierguard.
 *
 * Verifies Standard Webhooks signatures and evaluates users on creation events.
 *
 * Known limits:
 * - Supabase Auth Hooks (HTTP) fire before or after user creation depending on
 *   the hook type. For "before_user_created" hooks, return 403 to block.
 *   For database webhooks (after creation), the response does not block the user;
 *   use the guard() function separately to gate API access.
 * - Timestamp tolerance is checked by this adapter: reject requests older than
 *   5 minutes (matches Standard Webhooks spec).
 */
export function createSupabaseAdapter(
  tg: TierguardInstance,
  opts: SupabaseAdapterOptions,
): SupabaseAdapter {
  const appId = opts.appId ?? 'default'
  const mode = opts.mode ?? 'shadow'

  return {
    async evaluate(input: EvaluateInput): Promise<DecisionResponse> {
      return tg.evaluate(input)
    },

    async buildContext(request: unknown): Promise<SignalSourceContext> {
      const body = (request ?? {}) as SupabaseDbWebhookBody
      const user = body.record ?? body.user
      return {
        appId,
        accountId: user?.id ?? 'unknown',
        email: user?.email ?? null,
        ipAddress: null,
        userAgent: null,
        browserPayload: null,
        extra: null,
      }
    },

    async handler(request: Request): Promise<Response> {
      const msgId = request.headers.get('webhook-id') ?? ''
      const msgTimestamp = request.headers.get('webhook-timestamp') ?? ''
      const msgSignature = request.headers.get('webhook-signature') ?? ''

      const rawBody = await request.text()

      if (
        !verifyStandardWebhookSignature(
          rawBody,
          msgId,
          msgTimestamp,
          msgSignature,
          opts.webhookSecret,
        )
      ) {
        return jsonResponse({ error: 'invalid_signature' }, 401)
      }

      let body: SupabaseDbWebhookBody
      try {
        body = JSON.parse(rawBody) as SupabaseDbWebhookBody
      } catch {
        return jsonResponse({ error: 'invalid_json' }, 400)
      }

      // Extract user from both payload formats
      const user = body.record ?? body.user
      if (!user?.id) {
        // Not a user event we care about; acknowledge and move on
        return jsonResponse({ received: true }, 200)
      }

      // Extract device ID from user_metadata. Treat as untrusted: validate via
      // readDeviceCookie which enforces the same VALID_ID pattern as the cookie path.
      const rawDeviceId =
        typeof user.user_metadata?.tg_device === 'string' ? user.user_metadata.tg_device : null
      const deviceCookieValue = readDeviceCookie(
        rawDeviceId !== null ? `${DEVICE_COOKIE_NAME}=${rawDeviceId}` : null,
      )
      const browserPayload: Record<string, unknown> | null =
        deviceCookieValue !== null ? { deviceCookie: deviceCookieValue } : null

      try {
        const result = await tg.evaluate({
          appId,
          externalId: user.id,
          email: user.email ?? null,
          phone: user.phone ?? null,
          browserPayload,
        })

        if (mode === 'shadow') {
          return jsonResponse({ received: true, tier: result.tier }, 200)
        }

        if (result.tier === 'deny' || result.tier === 'hold') {
          return jsonResponse({ error: 'access_denied', tier: result.tier }, 403)
        }

        return jsonResponse({ received: true, tier: result.tier }, 200)
      } catch {
        // Fail open: evaluation error should not block legitimate users
        return jsonResponse({ received: true, error: 'evaluation_failed' }, 200)
      }
    },
  }
}

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}
