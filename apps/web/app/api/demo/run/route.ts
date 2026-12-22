import { randomBytes } from 'node:crypto'
import { createFreemiumGuard } from '@freemium-guard/core'
import { createCreditPolicy } from '@freemium-guard/credit-policy'
import { createPGliteDatabase } from '@freemium-guard/db-postgres'
import { createHasher, resolveConfig } from '@freemium-guard/shared'

export const dynamic = 'force-dynamic'

/**
 * Stateless farm demo.
 *
 * The browser sends how many steps to run (1 to 3) and its device fingerprint.
 * Each request builds a fresh in-memory database, replays the steps with the
 * real engine, returns the result and throws the database away. Nothing is
 * stored between requests, so any server instance can answer any click.
 *
 *   step 1  Maya signs up
 *   step 2  she signs up again with a new inbox, same device and network
 *   step 3  both accounts verify the same card (a late hard signal)
 */

const APP = 'demo'
const EMAILS = ['maya.okafor@gmail.com', 'mokafor.dev@gmail.com']
// The demo replays two sign-ups from one visitor; this placeholder IP stands in for theirs.
const DEMO_IP = '203.0.113.24'

export async function POST(request: Request) {
  let body: { steps?: unknown; fingerprintHash?: unknown }
  try {
    body = await request.json()
  } catch {
    return Response.json({ error: 'Invalid JSON' }, { status: 400 })
  }
  const steps = Number(body.steps)
  if (!Number.isInteger(steps) || steps < 0 || steps > 3) {
    return Response.json({ error: 'steps must be 0, 1, 2 or 3' }, { status: 400 })
  }
  if (steps === 0) return Response.json({ accounts: [] })

  const fp =
    typeof body.fingerprintHash === 'string' && /^[a-f0-9]{16,128}$/i.test(body.fingerprintHash)
      ? body.fingerprintHash
      : null
  const userAgent = request.headers.get('user-agent')

  const secret = randomBytes(32).toString('hex')
  const hasher = createHasher(secret)
  const config = resolveConfig({ hmacSecret: secret, appId: APP, mode: 'shadow' })
  const db = createPGliteDatabase()
  const fg = createFreemiumGuard({
    config,
    db,
    hasher,
    creditPolicy: createCreditPolicy(config.creditPolicy),
  })

  try {
    const signups = Math.min(steps, 2)
    for (let i = 0; i < signups; i++) {
      await fg.evaluate({
        appId: APP,
        externalId: `user-${i + 1}`,
        email: EMAILS[i] ?? null,
        ipAddress: DEMO_IP,
        userAgent,
        browserPayload: fp ? { fingerprintHash: fp } : null,
      })
      // Keep sign-up times distinct so "oldest account" is well defined.
      await new Promise((r) => setTimeout(r, 5))
    }

    const ids = await db.transaction(async (tx) => {
      const out: string[] = []
      for (let i = 0; i < signups; i++) {
        const a = await tx.accounts.getByExternalId(APP, `user-${i + 1}`)
        if (a) out.push(a.id)
      }
      return out
    })

    if (steps === 3) {
      const card = hasher.hash('card-4242-shared', 1)
      for (const accountId of ids) {
        await fg.recordVerifiedSignals({
          appId: APP,
          accountId,
          signals: [{ signalType: 'card_fingerprint', valueHash: card, hmacKeyVersion: 1 }],
        })
      }
    }

    const accounts = await db.transaction(async (tx) => {
      const { decisions } = await tx.decisions.list({ appId: APP, since: new Date(0), limit: 50 })
      const out = []
      for (const [i, id] of ids.entries()) {
        const account = await tx.accounts.getById(id)
        const grants = (await tx.grants.listForAccount(APP, id)).filter(
          (g) => g.benefitType === 'credits',
        )
        const latest = decisions
          .filter((d) => d.accountId === id)
          .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())[0]
        out.push({
          id,
          email: EMAILS[i],
          tier: account?.riskTier ?? 'allow',
          score: account?.riskScore ?? 0,
          linked: Boolean(account?.clusterId),
          reasons: (latest?.reasons ?? [])
            .filter((r) => r.points > 0)
            .map((r) => ({ code: r.code, points: r.points })),
          credits: grants.reduce((s, g) => s + g.remaining, 0),
          granted: grants.reduce((s, g) => s + g.amount, 0),
          grantStatus: grants[0]?.status ?? 'none',
        })
      }
      return out
    })

    return Response.json({ accounts })
  } catch (err) {
    console.error('[demo] run failed', err)
    return Response.json({ error: 'The demo engine failed. Try again.' }, { status: 500 })
  } finally {
    await db.end()
  }
}
