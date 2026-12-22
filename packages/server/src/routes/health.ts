import type { DatabasePort } from '@freemium-guard/shared'
import type { Hono } from 'hono'

export function registerHealthRoute(app: Hono, db: DatabasePort): void {
  app.get('/v1/health', async (c) => {
    try {
      // Minimal DB liveness probe: open a transaction and do nothing.
      await db.transaction(async () => undefined)
      return c.json({ status: 'ok', db: 'connected', timestamp: new Date().toISOString() })
    } catch {
      return c.json(
        { status: 'degraded', db: 'unreachable', timestamp: new Date().toISOString() },
        503,
      )
    }
  })
}
