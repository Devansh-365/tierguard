/**
 * @tierguard/adapter-express
 *
 * Express middleware and Fastify plugin for tierguard.
 *
 * Provides guardMiddleware for Express AI routes and a Fastify plugin that
 * call guard() from @tierguard/credit-policy before each request.
 */

import type { TierguardInstance } from '@tierguard/core'
import { guard } from '@tierguard/credit-policy'
import type {
  AdapterOptions,
  AuthAdapterContract,
  DatabasePort,
  DecisionResponse,
  EvaluateInput,
  GuardResult,
  SignalSourceContext,
} from '@tierguard/shared'
import {
  buildDeviceCookieHeader,
  DEVICE_COOKIE_NAME,
  mintDeviceId,
  readDeviceCookie,
} from '@tierguard/shared'
import type { NextFunction, Request, Response } from 'express'
import type { FastifyInstance, FastifyPluginOptions, FastifyReply, FastifyRequest } from 'fastify'

export { DEVICE_COOKIE_NAME }

// ---------------------------------------------------------------------------
// Express guardMiddleware
// ---------------------------------------------------------------------------

/** Options for guardMiddleware. */
export interface GuardMiddlewareOptions {
  /** DatabasePort implementation used to call guard(). Required. */
  db: DatabasePort
  /** Tierguard app ID. Default: 'default'. */
  appId?: string
  /** Operating mode. Default: 'enforce'. Shadow mode logs but always passes. */
  mode?: 'shadow' | 'enforce'
  /**
   * Extract the account ID from the request.
   * Return null or undefined to skip the guard check for this request.
   */
  getAccountId: (req: Request) => string | null | undefined
  /** Benefit type to check. Default: 'credits'. */
  benefitType?: string
  /** Estimated token cost of this request. Default: 1. */
  cost?: number
  /**
   * Called when the request is denied due to insufficient credits.
   * Default: returns HTTP 402 with JSON error body.
   */
  onDenied?: (req: Request, res: Response, result: GuardResult) => void | Promise<void>
  /**
   * Called when the guard allows the request at a reduced model tier.
   * Default: attaches result to req.guardResult for downstream handlers.
   */
  onReduced?: (req: Request, res: Response, result: GuardResult) => void | Promise<void>
}

/** Extended Express Request with guardResult attached. */
export type GuardedRequest = Request & { guardResult?: GuardResult }

/**
 * Express middleware for guarding AI routes with freemium credit checks.
 *
 * Calls guard() before each request. If sufficient credits exist, calls next()
 * and attaches GuardResult to req.guardResult. If not, returns 402.
 *
 * @example
 * ```ts
 * import { guardMiddleware } from '@tierguard/adapter-express'
 *
 * router.post('/generate',
 *   guardMiddleware({ db, getAccountId: (req) => req.user?.id }),
 *   async (req, res) => {
 *     const { modelTier } = (req as GuardedRequest).guardResult!
 *     // Use modelTier to pick model: 'standard' | 'reduced' | 'cheapest'
 *     const model = modelTier === 'cheapest' ? 'gpt-3.5-turbo' : 'gpt-4o'
 *     // ... call AI
 *   }
 * )
 * ```
 *
 * Known limits:
 * - Does NOT call recordSpend(). Call recordSpend() after the AI request completes
 *   to deduct actual tokens consumed.
 * - cost is an estimate; pass 0 to skip the pre-spend check and always call recordSpend.
 */
export function guardMiddleware(opts: GuardMiddlewareOptions) {
  const { appId = 'default', mode = 'enforce', benefitType = 'credits', cost = 1 } = opts

  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const accountId = opts.getAccountId(req)
    if (!accountId) {
      next()
      return
    }

    try {
      const result = await guard({ db: opts.db, appId, accountId, benefitType, cost })

      // Attach result for downstream handlers
      ;(req as GuardedRequest).guardResult = result

      if (mode === 'shadow') {
        next()
        return
      }

      if (!result.allowed) {
        if (opts.onDenied) {
          await opts.onDenied(req, res, result)
          return
        }
        res.status(402).json({
          error: 'insufficient_credits',
          reason: result.reason,
          modelTier: result.modelTier,
        })
        return
      }

      if (result.modelTier !== 'standard' && opts.onReduced) {
        await opts.onReduced(req, res, result)
      }

      next()
    } catch {
      // Fail open: guard errors must not break the application
      next()
    }
  }
}

// ---------------------------------------------------------------------------
// Fastify plugin
// ---------------------------------------------------------------------------

/** Options for fastifyTierguard. */
export interface FastifyGuardOptions extends FastifyPluginOptions {
  /** DatabasePort implementation used to call guard(). Required. */
  db: DatabasePort
  /** Tierguard app ID. Default: 'default'. */
  appId?: string
  /** Operating mode. Default: 'enforce'. */
  mode?: 'shadow' | 'enforce'
  /**
   * Extract the account ID from the Fastify request.
   * Return null or undefined to skip the guard check.
   */
  getAccountId: (req: FastifyRequest) => string | null | undefined
  /** Benefit type to check. Default: 'credits'. */
  benefitType?: string
  /** Estimated token cost of this request. Default: 1. */
  cost?: number
}

/** Extended Fastify Request with guardResult attached. */
export type GuardedFastifyRequest = FastifyRequest & { guardResult?: GuardResult }

/**
 * Fastify plugin for guarding AI routes with freemium credit checks.
 *
 * Registers a preHandler hook that calls guard() before each request.
 * Attaches GuardResult to request.guardResult for downstream handlers.
 *
 * @example
 * ```ts
 * import fastify from 'fastify'
 * import { fastifyTierguard } from '@tierguard/adapter-express'
 *
 * const app = fastify()
 * await app.register(fastifyTierguard, {
 *   db,
 *   getAccountId: (req) => (req.user as { id: string })?.id,
 * })
 * ```
 *
 * Known limits:
 * - The plugin applies to ALL routes registered after it. Scope it using
 *   Fastify's plugin encapsulation if you only want to guard specific routes.
 * - Does NOT call recordSpend(). Do that after the AI call completes.
 */
export async function fastifyTierguard(
  fastify: FastifyInstance,
  opts: FastifyGuardOptions,
): Promise<void> {
  const { appId = 'default', mode = 'enforce', benefitType = 'credits', cost = 1 } = opts

  fastify.addHook('preHandler', async (req: FastifyRequest, reply: FastifyReply) => {
    const accountId = opts.getAccountId(req)
    if (!accountId) return

    try {
      const result = await guard({ db: opts.db, appId, accountId, benefitType, cost })

      ;(req as GuardedFastifyRequest).guardResult = result

      if (mode === 'shadow') return

      if (!result.allowed) {
        await reply.status(402).send({
          error: 'insufficient_credits',
          reason: result.reason,
          modelTier: result.modelTier,
        })
      }
    } catch {
      // Fail open
    }
  })
}

// ---------------------------------------------------------------------------
// signupEvaluateMiddleware: device-cookie-aware signup evaluation
// ---------------------------------------------------------------------------

/**
 * Options for signupEvaluateMiddleware.
 */
export interface SignupEvaluateOptions {
  /** TierguardInstance from @tierguard/core. Required. */
  tg: TierguardInstance
  /** Tierguard app ID. Default: 'default'. */
  appId?: string
  /**
   * Operating mode. Default: 'shadow'.
   * In shadow mode evaluation always calls next(). In enforce mode deny and hold
   * respond 403 and do not call next(). step_up calls next(): the account's credits
   * stay pending until it verifies, so check req.tgDecision.tier and ask for an OTP.
   */
  mode?: 'shadow' | 'enforce'
  /**
   * Extract the external user ID from the request.
   * Return null or undefined to skip evaluation for this request.
   */
  getExternalId: (req: Request) => string | null | undefined
  /** Extract the email from the request. Optional. */
  getEmail?: (req: Request) => string | null | undefined
}

/** Extended Express Request with tgDecision attached after signup evaluation. */
export type EvaluatedRequest = Request & { tgDecision?: DecisionResponse }

/**
 * Express middleware for signup evaluation with device cookie tracking.
 *
 * On each request it reads tg_device from the incoming Cookie header. When the
 * browser has no cookie it mints a fresh ID, uses it for scoring so the first
 * account is grouped correctly, and sets it on the response via Set-Cookie.
 * When the browser already has a cookie it is passed through as-is and the
 * response cookie is not overwritten.
 *
 * The evaluated decision is attached to req.tgDecision for downstream handlers.
 *
 * @example
 * ```ts
 * import { signupEvaluateMiddleware } from '@tierguard/adapter-express'
 *
 * router.post('/auth/signup',
 *   signupEvaluateMiddleware({
 *     tg,
 *     appId: 'my-app',
 *     mode: 'enforce',
 *     getExternalId: (req) => req.body.userId,
 *     getEmail: (req) => req.body.email,
 *   }),
 *   async (req, res) => {
 *     const { tgDecision } = req as EvaluatedRequest
 *     res.json({ tier: tgDecision?.tier })
 *   },
 * )
 * ```
 */
export function signupEvaluateMiddleware(opts: SignupEvaluateOptions) {
  const { appId = 'default', mode = 'shadow' } = opts
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const externalId = opts.getExternalId(req)
    if (!externalId) {
      next()
      return
    }

    const headers = req.headers
    const cookieRaw = headers['cookie']
    const cookieHeader = typeof cookieRaw === 'string' ? cookieRaw : null
    const existingId = readDeviceCookie(cookieHeader)

    // Mint before scoring so the browser's first account records the same ID we set below.
    const deviceId = existingId ?? mintDeviceId()

    const fpRaw = headers['x-tg-fingerprint']
    const fingerprintHash = typeof fpRaw === 'string' ? fpRaw : null
    const challengeRaw = headers['x-tg-challenge']
    const challengeToken = typeof challengeRaw === 'string' ? challengeRaw : null

    const browserPayload: Record<string, unknown> = { deviceCookie: deviceId }
    if (fingerprintHash != null) browserPayload.fingerprintHash = fingerprintHash
    if (challengeToken != null) browserPayload.challengeToken = challengeToken

    try {
      const email = opts.getEmail?.(req) ?? null
      const ipAddress = req.ip ?? null
      const uaRaw = headers['user-agent']
      const userAgent = typeof uaRaw === 'string' ? uaRaw : null

      const decision = await opts.tg.evaluate({
        appId,
        externalId,
        email,
        ipAddress,
        userAgent,
        browserPayload,
      })

      ;(req as EvaluatedRequest).tgDecision = decision

      if (existingId == null) {
        res.append('Set-Cookie', buildDeviceCookieHeader(deviceId))
      }

      if (mode === 'enforce') {
        if (decision.tier === 'deny' || decision.tier === 'hold') {
          res.status(403).json({ error: 'signup_blocked', tier: decision.tier })
          return
        }
      }

      next()
    } catch {
      next()
    }
  }
}

// ---------------------------------------------------------------------------
// AuthAdapterContract implementation (for adapter-test-suite conformance)
// ---------------------------------------------------------------------------

/** Options for createExpressAdapter. */
export interface ExpressAdapterOptions extends AdapterOptions {}

/** Express adapter implementing AuthAdapterContract. */
export interface ExpressAdapter extends AuthAdapterContract {}

/**
 * Create an AuthAdapterContract implementation for Express/Fastify.
 *
 * Used when you want to run the shared adapter conformance suite
 * or call evaluate() directly in route handlers.
 *
 * @example
 * ```ts
 * const tgAdapter = createExpressAdapter(tg, { appId: 'myapp' })
 * const decision = await tgAdapter.evaluate({ appId: 'myapp', externalId: userId, email })
 * ```
 */
export function createExpressAdapter(
  tg: TierguardInstance,
  opts?: ExpressAdapterOptions,
): ExpressAdapter {
  const appId = opts?.appId ?? 'default'

  return {
    async evaluate(input: EvaluateInput): Promise<DecisionResponse> {
      return tg.evaluate(input)
    },

    async buildContext(request: unknown): Promise<SignalSourceContext> {
      const req = (request ?? {}) as Partial<Request> & Record<string, unknown>
      const headers = req.headers as Record<string, string | string[] | undefined> | undefined
      const cookieRaw = headers?.['cookie']
      const cookieHeader = typeof cookieRaw === 'string' ? cookieRaw : null
      const deviceCookie = readDeviceCookie(cookieHeader)
      const fpRaw = headers?.['x-tg-fingerprint']
      const fingerprintHash = typeof fpRaw === 'string' ? fpRaw : null
      const challengeRaw = headers?.['x-tg-challenge']
      const challengeToken = typeof challengeRaw === 'string' ? challengeRaw : null
      const browserPayload: Record<string, unknown> | null =
        deviceCookie != null || fingerprintHash != null
          ? {
              ...(deviceCookie != null ? { deviceCookie } : {}),
              ...(fingerprintHash != null ? { fingerprintHash } : {}),
              ...(challengeToken != null ? { challengeToken } : {}),
            }
          : null
      const uaRaw = headers?.['user-agent']
      return {
        appId,
        accountId: (req['userId'] as string | undefined) ?? 'unknown',
        email: null,
        ipAddress: (req['ip'] as string | undefined) ?? null,
        userAgent: typeof uaRaw === 'string' ? uaRaw : null,
        browserPayload,
        extra: null,
      }
    },
  }
}
