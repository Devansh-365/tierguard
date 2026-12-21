import { describe, expect, it } from 'vitest'
import type { AuthAdapterContract } from '../ports/auth-adapter.js'
import { MAGIC_APP_ID, MAGIC_EMAILS, makeMagicHash } from './fixtures.js'

/**
 * Shared adapter conformance suite (WP0 requirement).
 *
 * Any AuthAdapterContract implementation must pass these tests.
 * Currently vacuously runnable; WP7 (Better Auth adapter) will fill in
 * concrete assertions.
 *
 * Usage:
 * ```ts
 * import { adapterTestSuite } from '@freemium-guard/shared/testing'
 * adapterTestSuite(() => myAdapter)
 * ```
 */
export function adapterTestSuite(makeAdapter: () => AuthAdapterContract): void {
  describe('AuthAdapterContract conformance suite', () => {
    let adapter: AuthAdapterContract

    beforeEach(() => {
      adapter = makeAdapter()
    })

    it('evaluate() returns a DecisionResponse with required fields', async () => {
      const response = await adapter.evaluate({
        appId: MAGIC_APP_ID,
        externalId: 'adapter-test-user-1',
        email: MAGIC_EMAILS.ALLOW,
      })

      expect(response).toMatchObject({
        decisionId: expect.any(String),
        tier: expect.stringMatching(/^(allow|allow_reduced|step_up|hold|deny)$/),
        score: expect.any(Number),
        reasons: expect.any(Array),
        phase: expect.stringMatching(/^(sync|async)$/),
        evaluationDurationMs: expect.any(Number),
        mode: expect.stringMatching(/^(shadow|enforce)$/),
      })
    })

    it('evaluate() score is in [0, 100]', async () => {
      const response = await adapter.evaluate({
        appId: MAGIC_APP_ID,
        externalId: 'adapter-test-user-2',
        email: MAGIC_EMAILS.ALLOW,
      })
      expect(response.score).toBeGreaterThanOrEqual(0)
      expect(response.score).toBeLessThanOrEqual(100)
    })

    it('buildContext() returns a SignalSourceContext', async () => {
      const ctx = await adapter.buildContext({})
      expect(ctx).toMatchObject({
        appId: expect.any(String),
        accountId: expect.any(String),
      })
    })
  })
}

// Vitest needs beforeEach in scope
import { beforeEach } from 'vitest'
