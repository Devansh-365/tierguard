import { randomBytes } from 'node:crypto'
import { createTierguard } from '@tierguard/core'
import { createCreditPolicy } from '@tierguard/credit-policy'
import { createPGliteDatabase } from '@tierguard/db-postgres'
import { createHasher, resolveConfig } from '@tierguard/shared'
import { emailFor, MAX_SIGNUPS as MAX, OPTIONS, type Signup } from '../../../../lib/farm'

export const dynamic = 'force-dynamic'

/**
 * Stateless farm simulator.
 *
 * The browser sends the list of sign-ups the visitor built, each with the tricks they
 * picked (inbox, device, network, phone, card), plus its own device fingerprint. Each
 * request builds a fresh in-memory database, replays every sign-up through the real
 * engine, and returns what each account scored, which clues matched which earlier
 * accounts, and where the free credits ended up. Nothing is stored between requests.
 */

const APP = 'demo'
// Placeholder addresses and numbers from documentation ranges, standing in for the visitor's.
const HOME_IP = '203.0.113.24'
const SAME_PHONE = '+12025550143'

function pick<T extends string>(v: unknown, allowed: readonly T[]): T | null {
  return typeof v === 'string' && (allowed as readonly string[]).includes(v) ? (v as T) : null
}

function parseSignups(raw: unknown): Signup[] | null {
  if (!Array.isArray(raw) || raw.length > MAX) return null
  const out: Signup[] = []
  for (const r of raw) {
    if (!r || typeof r !== 'object') return null
    const o = r as Record<string, unknown>
    const inbox = pick(o.inbox, OPTIONS.inbox)
    const device = pick(o.device, OPTIONS.device)
    const network = pick(o.network, OPTIONS.network)
    const phone = pick(o.phone, OPTIONS.phone)
    const card = pick(o.card, OPTIONS.card)
    if (!inbox || !device || !network || !phone || !card) return null
    out.push({ inbox, device, network, phone, card })
  }
  return out
}

export async function POST(request: Request) {
  let body: { signups?: unknown; fingerprintHash?: unknown }
  try {
    body = await request.json()
  } catch {
    return Response.json({ error: 'Invalid JSON' }, { status: 400 })
  }
  const signups = parseSignups(body.signups)
  if (!signups) {
    return Response.json({ error: `Send up to ${MAX} sign-ups` }, { status: 400 })
  }
  if (signups.length === 0) return Response.json({ accounts: [] })

  const fp =
    typeof body.fingerprintHash === 'string' && /^[a-f0-9]{16,128}$/i.test(body.fingerprintHash)
      ? body.fingerprintHash
      : null
  const userAgent = request.headers.get('user-agent') ?? 'Mozilla/5.0'

  const secret = randomBytes(32).toString('hex')
  const hasher = createHasher(secret)
  const config = resolveConfig({ hmacSecret: secret, appId: APP, mode: 'enforce' })
  const db = createPGliteDatabase()
  const tg = createTierguard({
    config,
    db,
    hasher,
    creditPolicy: createCreditPolicy(config.creditPolicy),
  })
  const sharedCard = hasher.hash('card-4242-shared', 1)
  // The cookie the Better Auth adapter would set in this visitor's browser.
  const thisBrowserCookie = randomBytes(16).toString('hex')

  try {
    const ids: string[] = []
    const emails: string[] = []
    for (const [i, s] of signups.entries()) {
      const email = emailFor(s, i)
      emails.push(email)
      const fresh = s.device === 'fresh'
      await tg.evaluate({
        appId: APP,
        externalId: `user-${i + 1}`,
        email,
        phone: s.phone === 'same' ? SAME_PHONE : s.phone === 'new' ? `+120255501${50 + i}` : null,
        ipAddress: s.network === 'vpn' ? `198.51.100.${20 + i}` : HOME_IP,
        // A fresh browser profile looks like a different browser build too.
        userAgent: fresh ? `${userAgent} Profile/${i + 1}` : userAgent,
        // A fresh browser profile has its own cookie and fingerprint.
        browserPayload: fresh
          ? {
              deviceCookie: randomBytes(16).toString('hex'),
              fingerprintHash: randomBytes(16).toString('hex'),
            }
          : { deviceCookie: thisBrowserCookie, ...(fp ? { fingerprintHash: fp } : {}) },
      })
      const id = await db.transaction(async (tx) => {
        const a = await tx.accounts.getByExternalId(APP, `user-${i + 1}`)
        return a?.id ?? null
      })
      if (!id) throw new Error('account missing after evaluate')
      ids.push(id)

      // Card checks happen after sign-up, when the account adds a card for its trial.
      if (s.card !== 'none') {
        const value =
          s.card === 'same' ? sharedCard : hasher.hash(`card-${randomBytes(4).toString('hex')}`, 1)
        await tg.recordVerifiedSignals({
          appId: APP,
          accountId: id,
          signals: [{ signalType: 'card_fingerprint', valueHash: value, hmacKeyVersion: 1 }],
        })
      }
      // Keep sign-up times distinct so "oldest account" is well defined.
      await new Promise((r) => setTimeout(r, 5))
    }

    const accounts = await db.transaction(async (tx) => {
      const { decisions } = await tx.decisions.list({ appId: APP, since: new Date(0), limit: 100 })
      const signalsBy = new Map<string, Array<{ type: string; hash: string; tier: string }>>()
      for (const id of ids) {
        const rows = await tx.signals.getByAccount(id)
        signalsBy.set(
          id,
          rows.map((r) => ({ type: r.signalType, hash: r.valueHash, tier: r.linkTier })),
        )
      }

      const out = []
      for (const [i, id] of ids.entries()) {
        const account = await tx.accounts.getById(id)
        const grants = (await tx.grants.listForAccount(APP, id)).filter(
          (g) => g.benefitType === 'credits',
        )
        const mine = decisions
          .filter((d) => d.accountId === id)
          .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
        const latest = mine[0]

        // Which earlier or later accounts share each clue with this one.
        const signals = (signalsBy.get(id) ?? []).map((s) => {
          const matches: number[] = []
          for (const [j, other] of ids.entries()) {
            if (j === i) continue
            if ((signalsBy.get(other) ?? []).some((o) => o.type === s.type && o.hash === s.hash))
              matches.push(j)
          }
          return { type: s.type, tier: s.tier, matches }
        })

        out.push({
          id,
          email: emails[i],
          tier: account?.riskTier ?? 'allow',
          score: account?.riskScore ?? 0,
          clusterId: account?.clusterId ?? null,
          reasons: (latest?.reasons ?? [])
            .filter((r) => r.points > 0)
            .map((r) => ({ code: r.code, points: r.points })),
          durationMs: latest?.durationMs ?? null,
          signals,
          credits: grants.reduce((s, g) => s + g.remaining, 0),
          granted: grants.reduce((s, g) => s + g.amount, 0),
          grantStatus: grants[0]?.status ?? 'none',
        })
      }
      return out
    })

    return Response.json({ accounts })
  } catch (err) {
    console.error('[demo] farm failed', err)
    return Response.json({ error: 'The demo engine failed. Try again.' }, { status: 500 })
  } finally {
    await db.end()
  }
}
