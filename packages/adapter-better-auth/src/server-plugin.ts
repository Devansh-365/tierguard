import { createTierguard } from '@tierguard/core'
import { createCreditPolicy } from '@tierguard/credit-policy'
import type {
  AuthAdapterContract,
  CreditPolicyEngine,
  DatabasePort,
  DecisionResponse,
  HashingPort,
  SignalSourceContext,
  TierguardConfigInput,
} from '@tierguard/shared'
import {
  buildDeviceCookieHeader,
  createHasher,
  DEVICE_COOKIE_NAME,
  mintDeviceId,
  readDeviceCookie as readDeviceCookieHeader,
  resolveConfig,
} from '@tierguard/shared'
import type { BetterAuthPlugin } from 'better-auth'
import { APIError, createAuthEndpoint, createAuthMiddleware } from 'better-auth/api'

/** HttpOnly cookie name used by the server to identify devices across signups. */
export { DEVICE_COOKIE_NAME }

/**
 * Fixed secret used only outside production when none is configured. It keeps links stable
 * across dev restarts. A random secret per process would silently break every link on restart.
 */
const DEV_ONLY_HMAC_SECRET = 'tierguard-dev-only-secret-do-not-use-in-production'
let warnedDevSecret = false

/**
 * The HMAC secret decides which hashes match, so it must stay the same across restarts and
 * instances. Missing in production: throw. Missing elsewhere: use a fixed dev secret and warn.
 */
function resolveHmacSecret(configured: string | undefined): string {
  const secret = configured ?? process.env.TIERGUARD_HMAC_SECRET
  if (secret) return secret
  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      'tierguard: TIERGUARD_HMAC_SECRET is not set. Set it to a fixed random value of at least 32 characters (openssl rand -hex 32). Without it, accounts cannot be linked across restarts.',
    )
  }
  if (!warnedDevSecret) {
    warnedDevSecret = true
    console.warn(
      'tierguard: TIERGUARD_HMAC_SECRET is not set, using a fixed development secret. Set it before deploying.',
    )
  }
  return DEV_ONLY_HMAC_SECRET
}

export interface TierguardPluginOptions {
  /** DatabasePort implementation (required). */
  db: DatabasePort
  /**
   * Config input. Defaults to shadow mode with the HMAC secret from the TIERGUARD_HMAC_SECRET
   * env var. With no secret, it throws in production and uses a fixed dev secret elsewhere.
   */
  config?: TierguardConfigInput
  /** Credit policy engine. If omitted, default tier rules are used. */
  creditPolicy?: CreditPolicyEngine
  /**
   * Override operating mode, taking precedence over config.mode.
   * Default: 'shadow' (never blocks; safe for first install).
   */
  mode?: 'shadow' | 'enforce'
  /** Hasher implementation. Defaults to NodeCryptoHasher. */
  hasher?: HashingPort
}

/**
 * Better Auth server plugin for tierguard (WP7).
 *
 * Usage:
 * ```ts
 * import { betterAuth } from 'better-auth'
 * import { tierguard } from '@tierguard/adapter-better-auth'
 *
 * export const auth = betterAuth({
 *   plugins: [tierguard({ db })],
 * })
 * ```
 *
 * Shadow mode (default): evaluates every signup, never blocks, logs decisions.
 * Enforce mode: denies sign-up for the 'deny' tier; returns step_up for 'step_up'.
 */
export function tierguard(options: TierguardPluginOptions): BetterAuthPlugin {
  const { db } = options

  const configInput: TierguardConfigInput = {
    appId: 'default',
    mode: 'shadow',
    ...options.config,
    ...(options.mode ? { mode: options.mode } : {}),
    hmacSecret: resolveHmacSecret(options.config?.hmacSecret),
  }

  const config = resolveConfig(configInput)
  const hasher = options.hasher ?? createHasher(config.hmacSecret)
  const creditPolicy = options.creditPolicy ?? createCreditPolicy(config.creditPolicy)
  const tg = createTierguard({ config, db, creditPolicy, hasher })

  // A browser's first sign-up has no device cookie yet. Mint its ID before scoring so the
  // first account records it too, then set that same ID on the response in the after hook.
  const mintedDeviceIds = new WeakMap<Request, string>()
  function deviceIdFor(request: Request): string {
    const existing = readDeviceCookie(request) ?? mintedDeviceIds.get(request)
    if (existing) return existing
    const minted = mintDeviceId()
    mintedDeviceIds.set(request, minted)
    return minted
  }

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
    id: 'tierguard',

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
                  const fingerprintHash = request?.headers.get('x-tg-fingerprint') ?? null
                  const challengeToken = request?.headers.get('x-tg-challenge') ?? null
                  const deviceCookieValue = request != null ? deviceIdFor(request) : null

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
                    decision = await tg.evaluate({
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
                        code: 'TG_EVALUATE_FAILED',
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
                        code: 'TG_DENY',
                      })
                    }
                    if (decision.tier === 'step_up') {
                      throw new APIError('FORBIDDEN', {
                        message: 'Additional verification required to complete sign up.',
                        code: 'TG_STEP_UP',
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

                  // If the user row already has a tierguard account, record the signal
                  try {
                    const tgAccount = await db.transaction((tx) =>
                      tx.accounts.getByExternalId(config.appId, userId),
                    )
                    if (!tgAccount) return

                    await tg.recordVerifiedSignals({
                      appId: config.appId,
                      accountId: tgAccount.id,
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

            // Reuse the ID the sign-up was scored with, so the first account stays linked.
            const deviceId = mintedDeviceIds.get(req) ?? mintDeviceId()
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
       * GET /api/auth/tg/challenge
       *
       * Issues a server-signed single-use challenge token for the browser SDK.
       * The browser SDK embeds this in the signup payload via the x-tg-challenge header.
       */
      tgChallenge: createAuthEndpoint('/tg/challenge', { method: ['GET', 'POST'] }, async (ctx) => {
        const token = await tg.issueChallenge(config.appId)
        return ctx.json({ token })
      }),

      /**
       * GET /api/auth/tg/decision?userId=<id>
       *
       * Returns the most recent DecisionResponse for a user (one-time retrieval).
       * Useful for attaching the decision to a session or for client-side UI.
       */
      tgDecision: createAuthEndpoint('/tg/decision', { method: 'GET' }, async (ctx) => {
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
export function createBetterAuthAdapter(options: TierguardPluginOptions): AuthAdapterContract {
  const configInput: TierguardConfigInput = {
    appId: 'default',
    mode: 'shadow',
    ...options.config,
    ...(options.mode ? { mode: options.mode } : {}),
    hmacSecret: resolveHmacSecret(options.config?.hmacSecret),
  }

  const config = resolveConfig(configInput)
  const hasher = options.hasher ?? createHasher(config.hmacSecret)
  const creditPolicy = options.creditPolicy ?? createCreditPolicy(config.creditPolicy)
  const tg = createTierguard({ config, db: options.db, creditPolicy, hasher })

  return {
    async evaluate(input) {
      return tg.evaluate(input)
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

/** Read the tg_device cookie value from a Request, or null if absent. */
function readDeviceCookie(request: Request): string | null {
  return readDeviceCookieHeader(request.headers.get('cookie'))
}
