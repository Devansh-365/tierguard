import type { DecisionResponse } from '../types/decision.js'
import type { SignalSourceContext } from './signal-source.js'

/**
 * Input from the framework adapter to the core engine for evaluation.
 */
export interface EvaluateInput {
  appId: string
  externalId: string
  provider?: string | null
  providerSub?: string | null
  email?: string | null
  phone?: string | null
  ipAddress?: string | null
  userAgent?: string | null
  browserPayload?: Record<string, unknown> | null
  idempotencyKey?: string | null
  extra?: Record<string, unknown> | null
}

/**
 * Framework adapter interface contract (section 3.14).
 *
 * Each adapter (Better Auth, Auth.js, Supabase, Clerk, etc.) implements this
 * interface. The core engine calls evaluate() on signup/login events.
 *
 * Adapters pass shared adapter-test-suite from packages/shared/testing.
 */
export interface AuthAdapterContract {
  /**
   * Called by the framework adapter on each signup or login event.
   * Returns a DecisionResponse the adapter uses to gate the signup.
   */
  evaluate(input: EvaluateInput): Promise<DecisionResponse>

  /**
   * Build a SignalSourceContext from the adapter's native request object.
   * Used internally to normalize framework-specific types.
   */
  buildContext(request: unknown): Promise<SignalSourceContext>
}

/**
 * Options passed when constructing a framework adapter.
 */
export interface AdapterOptions {
  appId?: string
  mode?: 'shadow' | 'enforce'
  /** Override the endpoint for browser SDK challenge token requests. */
  challengeEndpoint?: string
}
