/**
 * @freemium-guard/adapter-express
 *
 * Express middleware and Fastify plugin for freemium-guard.
 *
 * Provides guardMiddleware for Express AI routes and a Fastify plugin that
 * call guard() from @freemium-guard/credit-policy before each request.
 */

import type { FreemiumGuardInstance } from '@freemium-guard/core'
import { guard } from '@freemium-guard/credit-policy'
import type {
  AdapterOptions,
  AuthAdapterContract,
  DatabasePort,
  DecisionResponse,
  EvaluateInput,
  GuardResult,
  SignalSourceContext,
} from '@freemium-guard/shared'
import type { NextFunction, Request, Response } from 'express'
import type { FastifyInstance, FastifyPluginOptions, FastifyReply, FastifyRequest } from 'fastify'

// ---------------------------------------------------------------------------
// Express guardMiddleware
// ---------------------------------------------------------------------------

/** Options for guardMiddleware. */
export interface GuardMiddlewareOptions {
  /** DatabasePort implementation used to call guard(). Required. */
  db: DatabasePort
  /** Freemium-guard app ID. Default: 'default'. */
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
 * import { guardMiddleware } from '@freemium-guard/adapter-express'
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

/** Options for fastifyFreemiumGuard. */
export interface FastifyGuardOptions extends FastifyPluginOptions {
  /** DatabasePort implementation used to call guard(). Required. */
  db: DatabasePort
  /** Freemium-guard app ID. Default: 'default'. */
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
 * import { fastifyFreemiumGuard } from '@freemium-guard/adapter-express'
 *
 * const app = fastify()
 * await app.register(fastifyFreemiumGuard, {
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
export async function fastifyFreemiumGuard(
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
 * const fgAdapter = createExpressAdapter(fg, { appId: 'myapp' })
 * const decision = await fgAdapter.evaluate({ appId: 'myapp', externalId: userId, email })
 * ```
 */
export function createExpressAdapter(
  fg: FreemiumGuardInstance,
  opts?: ExpressAdapterOptions,
): ExpressAdapter {
  const appId = opts?.appId ?? 'default'

  return {
    async evaluate(input: EvaluateInput): Promise<DecisionResponse> {
      return fg.evaluate(input)
    },

    async buildContext(request: unknown): Promise<SignalSourceContext> {
      const req = (request ?? {}) as Partial<Request> & Record<string, unknown>
      const headers = req.headers as Record<string, string> | undefined
      return {
        appId,
        accountId: (req['userId'] as string | undefined) ?? 'unknown',
        email: null,
        ipAddress: (req['ip'] as string | undefined) ?? null,
        userAgent: headers?.['user-agent'] ?? null,
        browserPayload: null,
        extra: null,
      }
    },
  }
}
