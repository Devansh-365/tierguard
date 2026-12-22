import { randomBytes } from 'node:crypto'
import { createFreemiumGuard } from '@freemium-guard/core'
import { createCreditPolicy } from '@freemium-guard/credit-policy'
import type {
  AuthAdapterContract,
  CreditPolicyEngine,
  DatabasePort,
  DecisionResponse,
  FreemiumGuardConfigInput,
  HashingPort,
  SignalSourceContext,
} from '@freemium-guard/shared'
import { createHasher, resolveConfig } from '@freemium-guard/shared'
import type { BetterAuthPlugin } from 'better-auth'
import { APIError, createAuthEndpoint, createAuthMiddleware } from 'better-auth/api'

/** HttpOnly cookie name used by the server to identify devices across signups. */
export const DEVICE_COOKIE_NAME = 'fg_device'

/** Cookie lifetime in seconds (1 year). */
const DEVICE_COOKIE_MAX_AGE = 365 * 24 * 3600

export interface FreemiumGuardPluginOptions {
  /** DatabasePort implementation (required). */
  db: DatabasePort
  /**
   * Config input. Defaults to shadow mode with HMAC secret from FG_HMAC_SECRET
   * env var, or a randomly generated one (safe for development).
   */
  config?: FreemiumGuardConfigInput
  /** Credit policy engine. If omitted, default tier rules are used. */
  creditPolicy?: CreditPolicyEngine
  /**
   * Override operating mode, taking precedence over config.mode.
   * Default: 'shadow' (never blocks; safe for first install).
   */
  mode?: 'shadow' | 'enforce'
  /** Hasher implementation. Defaults to NodeCryptoHasher. */
  hasher?: HashingPort
  /** Also run evaluate() on sign-in, not just sign-up. Default: false. */
  runOnSignIn?: boolean
}

/**
 * Better Auth server plugin for freemium-guard (WP7).
 *
 * Usage:
 * ```ts
 * import { betterAuth } from 'better-auth'
 * import { freemiumGuard } from '@freemium-guard/adapter-better-auth'
 *
 * export const auth = betterAuth({
 *   plugins: [freemiumGuard({ db })],
 * })
 * ```
 *
 * Shadow mode (default): evaluates every signup, never blocks, logs decisions.
 * Enforce mode: denies sign-up for the 'deny' tier; returns step_up for 'step_up'.
 */
export function freemiumGuard(options: FreemiumGuardPluginOptions): BetterAuthPlugin {
  const { db } = options

  const configInput: FreemiumGuardConfigInput = {
    hmacSecret: process.env.FG_HMAC_SECRET ?? randomBytes(32).toString('hex'),
    appId: 'default',
    mode: 'shadow',
    ...options.config,
    ...(options.mode ? { mode: options.mode } : {}),
  }

  const config = resolveConfig(configInput)
  const hasher = options.hasher ?? createHasher(config.hmacSecret)
  const creditPolicy = options.creditPolicy ?? createCreditPolicy(config.creditPolicy)
  const fg = createFreemiumGuard({ config, db, creditPolicy, hasher })

  /**
   * In-memory store for decisions pending retrieval (keyed by externalId).
   * Cleared on first GET to avoid unbounded growth.
   */
  const pendingDecisions = new Map<string, DecisionResponse>()

  /**
   * Hash an OAuth provider sub (e.g. Google sub) for use as an oauth_sub signal.
   * We prefix with provider to avoid cross-provider hash collisions.
   */
  function oauthSubHash(provider: string, sub: string): string {
    return hasher.hash(`${provider}:${sub}`, hasher.activeKeyVersion)
  }

  return {
    id: 'freemiumGuard',

    init(_ctx) {
      return {
        options: {
          databaseHooks: {
            user: {
              create: {
                async before(
                  user: Record<string, unknown>,
                  context: { request?: Request; path?: string } | null,
                ) {
                  const externalId = user.id as string
                  const email = (user.email as string | null | undefined) ?? null
                  const request = context?.request ?? null

                  const ipAddress = request != null ? extractIp(request) : null
                  const userAgent = request?.headers.get('user-agent') ?? null
                  const fingerprintHash = request?.headers.get('x-fg-fingerprint') ?? null
                  const challengeToken = request?.headers.get('x-fg-challenge') ?? null
                  const deviceCookieValue = request != null ? readDeviceCookie(request) : null

                  const browserPayload: Record<string, unknown> | null =
                    fingerprintHash != null || deviceCookieValue != null
                      ? {
                          ...(fingerprintHash != null ? { fingerprintHash } : {}),
                          ...(challengeToken != null ? { challengeToken } : {}),
                          ...(deviceCookieValue != null ? { deviceCookie: deviceCookieValue } : {}),
                        }
                      : null

                  let decision: DecisionResponse
                  try {
                    decision = await fg.evaluate({
                      appId: config.appId,
                      externalId,
                      email,
                      ipAddress,
                      userAgent,
                      browserPayload,
                    })
                  } catch {
                    // On evaluate error, apply configured failureMode
                    if (config.creditPolicy.failureMode === 'closed' && config.mode === 'enforce') {
                      throw new APIError('INTERNAL_SERVER_ERROR', {
                        message: 'Sign up temporarily unavailable. Please try again.',
                        code: 'FG_EVALUATE_FAILED',
                      })
                    }
                    // fail open: allow the signup and continue
                    return { data: user }
                  }

                  pendingDecisions.set(externalId, decision)

                  if (config.mode === 'enforce') {
                    if (decision.tier === 'deny') {
                      throw new APIError('FORBIDDEN', {
                        message:
                          'Sign up blocked. If you believe this is an error, please contact support.',
                        code: 'FG_DENY',
                      })
                    }
                    if (decision.tier === 'step_up') {
                      throw new APIError('FORBIDDEN', {
                        message: 'Additional verification required to complete sign up.',
                        code: 'FG_STEP_UP',
                      })
                    }
                  }

                  return { data: user }
                },
              },
            },
            account: {
              create: {
                /**
                 * After Better Auth creates an OAuth account row (provider + providerAccountId),
                 * record the provider sub as an oauth_sub hard signal so that the same Google/
                 * GitHub account linking two sign-ups merges their clusters correctly.
                 */
                async after(account: Record<string, unknown>) {
                  const provider = account.provider as string | undefined
                  const providerAccountId = account.providerAccountId as string | undefined
                  const userId = account.userId as string | undefined

                  // Only process OAuth providers with a stable sub
                  if (!provider || !providerAccountId || !userId) return
                  if (provider === 'credential' || provider === 'email-otp') return

                  const subHash = oauthSubHash(provider, providerAccountId)

                  // If the user row already has a freemium-guard account, record the signal
                  try {
                    const fgAccount = await db.transaction((tx) =>
                      tx.accounts.getByExternalId(config.appId, userId),
                    )
                    if (!fgAccount) return

                    await fg.recordVerifiedSignals({
                      appId: config.appId,
                      accountId: fgAccount.id,
                      signals: [
                        {
                          signalType: 'oauth_sub',
                          valueHash: subHash,
                          confidence: 0.95,
                          hmacKeyVersion: hasher.activeKeyVersion,
                          linkable: true,
                        },
                      ],
                    })
                  } catch {
                    // Best-effort: do not fail account creation if signal recording fails
                  }
                },
              },
            },
          },
        },
      }
    },

    hooks: {
      after: [
        {
          /**
           * After sign-up / social callback: set the HttpOnly device cookie if
           * the client does not already have one.
           */
          matcher(ctx) {
            const path = ctx.path ?? ''
            return (
              path.includes('/sign-up') || path.includes('/sign-in') || path.includes('/callback')
            )
          },
          handler: createAuthMiddleware(async (ctx) => {
            // ctx.request is the incoming Request
            const req = ctx.request
            if (!req) return
            if (readDeviceCookie(req) != null) return // already has one

            const deviceId = randomBytes(16).toString('hex')
            const cookieStr = buildDeviceCookieHeader(deviceId)
            // ctx.context.responseHeaders is set by Better Auth for hooks
            const headers: Headers | undefined = (
              ctx as unknown as { context?: { responseHeaders?: Headers } }
            ).context?.responseHeaders
            if (headers) {
              headers.append('Set-Cookie', cookieStr)
            }
          }),
        },
      ],
    },

    endpoints: {
      /**
       * GET /api/auth/fg/challenge
       *
       * Issues a server-signed single-use challenge token for the browser SDK.
       * The browser SDK embeds this in the signup payload via the x-fg-challenge header.
       */
      fgChallenge: createAuthEndpoint('/fg/challenge', { method: 'GET' }, async (ctx) => {
        const token = await fg.issueChallenge(config.appId)
        return ctx.json({ token })
      }),

      /**
       * GET /api/auth/fg/decision?userId=<id>
       *
       * Returns the most recent DecisionResponse for a user (one-time retrieval).
       * Useful for attaching the decision to a session or for client-side UI.
       */
      fgDecision: createAuthEndpoint('/fg/decision', { method: 'GET' }, async (ctx) => {
        const url = new URL(ctx.request?.url ?? 'http://localhost/')
        const userId = url.searchParams.get('userId')
        if (!userId) {
          throw new APIError('BAD_REQUEST', { message: 'userId query param is required' })
        }
        const decision = pendingDecisions.get(userId)
        pendingDecisions.delete(userId)
        if (decision == null) {
          throw new APIError('NOT_FOUND', { message: 'No pending decision for this userId' })
        }
        return ctx.json(decision)
      }),
    },
  }
}

/**
 * Build an AuthAdapterContract from plugin options.
 * Used directly by adapterTestSuite and in custom integrations.
 */
export function createBetterAuthAdapter(options: FreemiumGuardPluginOptions): AuthAdapterContract {
  const configInput: FreemiumGuardConfigInput = {
    hmacSecret: process.env.FG_HMAC_SECRET ?? randomBytes(32).toString('hex'),
    appId: 'default',
    mode: 'shadow',
    ...options.config,
    ...(options.mode ? { mode: options.mode } : {}),
  }

  const config = resolveConfig(configInput)
  const hasher = options.hasher ?? createHasher(config.hmacSecret)
  const creditPolicy = options.creditPolicy ?? createCreditPolicy(config.creditPolicy)
  const fg = createFreemiumGuard({ config, db: options.db, creditPolicy, hasher })

  return {
    async evaluate(input) {
      return fg.evaluate(input)
    },

    async buildContext(request: unknown): Promise<SignalSourceContext> {
      const req = request instanceof Request ? request : null
      return {
        appId: config.appId,
        accountId: 'unknown',
        ipAddress: req != null ? extractIp(req) : null,
        userAgent: req != null ? req.headers.get('user-agent') : null,
        browserPayload: null,
        extra: null,
      }
    },
  }
}

/** Extract the best available IP from a Request, checking proxy headers first. */
function extractIp(request: Request): string | null {
  return (
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ??
    request.headers.get('x-real-ip') ??
    null
  )
}

/** Read the fg_device cookie value from a Request, or null if absent. */
function readDeviceCookie(request: Request): string | null {
  const cookieHeader = request.headers.get('cookie') ?? ''
  for (const part of cookieHeader.split(';')) {
    const trimmed = part.trim()
    const eqIdx = trimmed.indexOf('=')
    if (eqIdx === -1) continue
    const name = trimmed.slice(0, eqIdx).trim()
    const value = trimmed.slice(eqIdx + 1).trim()
    if (name === DEVICE_COOKIE_NAME) return value || null
  }
  return null
}

/** Build a Set-Cookie header string for the HttpOnly device cookie. */
function buildDeviceCookieHeader(deviceId: string): string {
  return [
    `${DEVICE_COOKIE_NAME}=${deviceId}`,
    `Max-Age=${DEVICE_COOKIE_MAX_AGE}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Secure',
  ].join('; ')
}
