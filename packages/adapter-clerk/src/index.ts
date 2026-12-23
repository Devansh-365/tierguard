/**
 * @tierguard/adapter-clerk
 *
 * Clerk webhook adapter for tierguard.
 *
 * Uses svix for webhook signature verification.
 * Handles user.created events to evaluate and gate freemium credits.
 */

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
import { Webhook, WebhookVerificationError } from 'svix'

// ---------------------------------------------------------------------------
// Clerk webhook payload types
// ---------------------------------------------------------------------------

interface ClerkEmailAddress {
  id: string
  email_address: string
  verification?: { status: string } | null
}

interface ClerkPhoneNumber {
  id: string
  phone_number: string
}

interface ClerkExternalAccount {
  provider?: string
  provider_user_id?: string
}

interface ClerkUserData {
  id: string
  email_addresses: ClerkEmailAddress[]
  phone_numbers: ClerkPhoneNumber[]
  primary_email_address_id?: string | null
  primary_phone_number_id?: string | null
  external_accounts?: ClerkExternalAccount[]
  created_at?: number
  unsafe_metadata?: Record<string, unknown>
}

interface ClerkWebhookEvent {
  type: string
  data: ClerkUserData
}

/** HttpOnly cookie name used by the server to identify devices across signups. */
export { DEVICE_COOKIE_NAME }

/**
 * Read the existing device ID from a Cookie header, or mint a fresh one if absent.
 *
 * Call this in your sign-up route or Next.js middleware. Store the returned
 * deviceId in Clerk unsafeMetadata as 'tg_device' before or right after the
 * user is created so the tierguard webhook handler can read it.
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

/** Options for createClerkAdapter. */
export interface ClerkAdapterOptions extends AdapterOptions {
  /** Webhook signing secret from the Clerk dashboard (starts with "whsec_"). */
  webhookSecret: string
}

/** Clerk adapter instance. Implements AuthAdapterContract + exposes handler(). */
export interface ClerkAdapter extends AuthAdapterContract {
  /**
   * HTTP handler for Clerk webhook events.
   *
   * Mount this at the endpoint configured in the Clerk dashboard:
   * ```ts
   * // Next.js App Router
   * export const POST = tgAdapter.handler.bind(tgAdapter)
   *
   * // Express
   * app.post('/api/webhooks/clerk', async (req, res) => {
   *   const r = await tgAdapter.handler(req as unknown as Request)
   *   res.status(r.status).json(await r.json())
   * })
   * ```
   *
   * Returns:
   * - 200: event acknowledged, decision in response body
   * - 400: webhook signature verification failed
   */
  handler(request: Request): Promise<Response>
}

/**
 * Create a Clerk webhook adapter for tierguard.
 *
 * Verifies incoming Clerk webhooks using svix and evaluates users on
 * user.created events.
 *
 * Known limits:
 * - Clerk cannot block signups synchronously. The webhook fires AFTER the
 *   user is created. This adapter records the tierguard decision; the
 *   host application must call guard() separately to gate AI routes.
 * - Other event types (user.updated, etc.) are acknowledged but not evaluated.
 * - step_up and hold tiers: the user is created; notify them via email or
 *   show a step-up prompt before releasing credits.
 */
export function createClerkAdapter(tg: TierguardInstance, opts: ClerkAdapterOptions): ClerkAdapter {
  const appId = opts.appId ?? 'default'

  return {
    async evaluate(input: EvaluateInput): Promise<DecisionResponse> {
      return tg.evaluate(input)
    },

    async buildContext(request: unknown): Promise<SignalSourceContext> {
      const data = (request ?? {}) as Partial<ClerkUserData>
      const primaryEmail =
        data.email_addresses?.find((e) => e.id === data.primary_email_address_id) ??
        data.email_addresses?.[0]
      return {
        appId,
        accountId: data.id ?? 'unknown',
        email: primaryEmail?.email_address ?? null,
        ipAddress: null,
        userAgent: null,
        browserPayload: null,
        extra: null,
      }
    },

    async handler(request: Request): Promise<Response> {
      const svixId = request.headers.get('svix-id') ?? ''
      const svixTimestamp = request.headers.get('svix-timestamp') ?? ''
      const svixSignature = request.headers.get('svix-signature') ?? ''

      const rawBody = await request.text()

      // Verify signature using the svix library
      const wh = new Webhook(opts.webhookSecret)
      let event: ClerkWebhookEvent
      try {
        wh.verify(rawBody, {
          'svix-id': svixId,
          'svix-timestamp': svixTimestamp,
          'svix-signature': svixSignature,
        })
        event = JSON.parse(rawBody) as ClerkWebhookEvent
      } catch (err) {
        if (err instanceof WebhookVerificationError) {
          return jsonResponse({ error: 'invalid_signature' }, 400)
        }
        return jsonResponse({ error: 'invalid_payload' }, 400)
      }

      // Only handle user.created; acknowledge other events
      if (event.type !== 'user.created') {
        return jsonResponse({ received: true }, 200)
      }

      const userData = event.data
      const primaryEmail =
        userData.email_addresses.find((e) => e.id === userData.primary_email_address_id) ??
        userData.email_addresses[0]
      const primaryPhone =
        userData.phone_numbers?.find((p) => p.id === userData.primary_phone_number_id) ??
        userData.phone_numbers?.[0]
      const externalAccount = userData.external_accounts?.[0]

      // Extract device ID from unsafeMetadata. Treat as untrusted: validate via
      // readDeviceCookie which enforces the same VALID_ID pattern as the cookie path.
      const rawDeviceId =
        typeof userData.unsafe_metadata?.tg_device === 'string'
          ? userData.unsafe_metadata.tg_device
          : null
      const deviceCookieValue = readDeviceCookie(
        rawDeviceId !== null ? `${DEVICE_COOKIE_NAME}=${rawDeviceId}` : null,
      )
      const browserPayload: Record<string, unknown> | null =
        deviceCookieValue !== null ? { deviceCookie: deviceCookieValue } : null

      try {
        const result = await tg.evaluate({
          appId,
          externalId: userData.id,
          email: primaryEmail?.email_address ?? null,
          phone: primaryPhone?.phone_number ?? null,
          provider: externalAccount?.provider ?? null,
          providerSub: externalAccount?.provider_user_id ?? null,
          browserPayload,
        })

        // Clerk cannot block signups: always return 200.
        // The decision is recorded; use guard() to gate AI routes.
        return jsonResponse(
          {
            received: true,
            decision: {
              tier: result.tier,
              decisionId: result.decisionId,
              mode: result.mode,
            },
          },
          200,
        )
      } catch {
        // Fail open: evaluation error should not break the signup flow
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
