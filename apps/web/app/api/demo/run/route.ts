import { createHasher } from '@freemium-guard/shared'
import { authReady } from '../../../../lib/auth'
import { db } from '../../../../lib/db'
import { getFg } from '../../../../lib/fg'

export const dynamic = 'force-dynamic'

/**
 * One-screen demo: each visitor gets a session id (kept in localStorage) and can
 *   signup  -> create a synthetic account scored by the real engine
 *   card    -> attach the same card fingerprint to every account in the session
 *   state   -> read back accounts, scores, links and credits
 * Data lives in memory only.
 */

type DemoAccount = { externalId: string; email: string; accountId: string; createdAt: string }
const sessions = new Map<string, DemoAccount[]>()
const INBOXES = ['maya.okafor', 'mokafor.dev', 'maya.trials', 'm.okafor.work']

function clientIp(h: Headers): string | null {
  return h.get('x-forwarded-for')?.split(',')[0]?.trim() || h.get('x-real-ip') || '127.0.0.1'
}

async function state(session: string) {
  const list = sessions.get(session) ?? []
  const rows = await db.transaction(async (tx) => {
    const out = []
    for (const a of list) {
      const account = await tx.accounts.getById(a.accountId)
      const grants = (await tx.grants.listForAccount('demo', a.accountId)).filter(
        (g) => g.benefitType === 'credits',
      )
      const page = await tx.decisions.list({ appId: 'demo', since: new Date(0), limit: 500 })
      const latest = page.decisions
        .filter((d) => d.accountId === a.accountId)
        .sort((x, y) => new Date(y.createdAt).getTime() - new Date(x.createdAt).getTime())[0]
      out.push({
        id: a.accountId,
        email: a.email,
        createdAt: a.createdAt,
        tier: account?.riskTier ?? 'allow',
        score: account?.riskScore ?? 0,
        clusterId: account?.clusterId ?? null,
        reasons: (latest?.reasons ?? [])
          .filter((r) => r.points > 0)
          .map((r) => ({ code: r.code, points: r.points })),
        credits: grants.reduce((s, g) => s + g.remaining, 0),
        granted: grants.reduce((s, g) => s + g.amount, 0),
        grantStatus: grants[0]?.status ?? 'none',
        frozen: grants.some((g) => g.status === 'frozen'),
      })
    }
    return out
  })
  return { accounts: rows }
}

export async function POST(request: Request) {
  await authReady
  let body: { action?: string; session?: string; fingerprintHash?: string }
  try {
    body = await request.json()
  } catch {
    return Response.json({ error: 'Invalid JSON' }, { status: 400 })
  }
  const session = body.session ?? ''
  if (!/^[a-z0-9]{8,32}$/.test(session))
    return Response.json({ error: 'Bad session' }, { status: 400 })
  const fg = getFg()
  const list = sessions.get(session) ?? []

  if (body.action === 'reset') {
    sessions.delete(session)
    return Response.json({ accounts: [] })
  }

  if (body.action === 'signup') {
    if (list.length >= INBOXES.length)
      return Response.json({ error: 'Demo limit reached. Reset to start again.' }, { status: 400 })
    const fp =
      typeof body.fingerprintHash === 'string' && /^[a-f0-9]{16,128}$/i.test(body.fingerprintHash)
        ? body.fingerprintHash
        : null
    const externalId = `demo-${session}-${list.length + 1}`
    const email = `${INBOXES[list.length]}.${session.slice(0, 4)}@gmail.com`
    const decision = await fg.evaluate({
      appId: 'demo',
      externalId,
      email,
      ipAddress: clientIp(request.headers),
      userAgent: request.headers.get('user-agent'),
      browserPayload: fp ? { fingerprintHash: fp } : null,
    })
    const account = await db.transaction((tx) => tx.accounts.getByExternalId('demo', externalId))
    if (!account) return Response.json({ error: 'Account was not created' }, { status: 500 })
    list.push({ externalId, email, accountId: account.id, createdAt: new Date().toISOString() })
    sessions.set(session, list)
    return Response.json({ ...(await state(session)), lastTier: decision.tier })
  }

  if (body.action === 'card') {
    if (list.length < 2)
      return Response.json({ error: 'Create two accounts first.' }, { status: 400 })
    const secret = process.env.FG_HMAC_SECRET ?? ''
    const cardHash = createHasher(secret).hash(`demo-card-${session}`, 1)
    for (const a of list) {
      await fg.recordVerifiedSignals({
        appId: 'demo',
        accountId: a.accountId,
        signals: [{ signalType: 'card_fingerprint', valueHash: cardHash, hmacKeyVersion: 1 }],
      })
    }
    return Response.json(await state(session))
  }

  return Response.json(await state(session))
}
