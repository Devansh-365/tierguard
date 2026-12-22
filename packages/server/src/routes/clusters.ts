import type { FreemiumGuardInstance } from '@freemium-guard/core'
import type { ClusterStatus, DatabasePort } from '@freemium-guard/shared'
import type { Hono, MiddlewareHandler } from 'hono'
import { internalError, notFoundError, validationError } from '../error.js'
import { SplitBodySchema } from '../schemas.js'

const VALID_STATUSES = new Set<string>([
  'active',
  'flagged',
  'frozen',
  'reviewed',
  'banned',
  'approved',
])

export function registerClustersRoutes(
  app: Hono,
  db: DatabasePort,
  fg: FreemiumGuardInstance,
  readAuth: MiddlewareHandler,
  writeAuth: MiddlewareHandler,
): void {
  // GET /v1/clusters
  app.get('/v1/clusters', readAuth, async (c) => {
    const appId = c.req.query('appId') ?? 'default'
    const statusRaw = c.req.query('status')
    const limitRaw = c.req.query('limit')
    const offsetRaw = c.req.query('offset')
    const limit = limitRaw ? Math.min(Math.max(parseInt(limitRaw, 10) || 50, 1), 200) : 50
    const offset = offsetRaw ? Math.max(parseInt(offsetRaw, 10) || 0, 0) : 0
    const status =
      statusRaw && VALID_STATUSES.has(statusRaw) ? (statusRaw as ClusterStatus) : undefined

    try {
      const clusters = await db.transaction((tx) =>
        tx.clusters.list(appId, { status, limit, offset }),
      )
      return c.json({ clusters, limit, offset })
    } catch (err) {
      return internalError(c, err)
    }
  })

  // GET /v1/clusters/:id
  app.get('/v1/clusters/:id', readAuth, async (c) => {
    const id = c.req.param('id')

    try {
      const cluster = await db.transaction((tx) => tx.clusters.getById(id))
      if (!cluster) return notFoundError(c, 'Cluster')
      return c.json(cluster)
    } catch (err) {
      return internalError(c, err)
    }
  })

  // POST /v1/clusters/:id/split  (write key required)
  app.post('/v1/clusters/:id/split', writeAuth, async (c) => {
    const clusterId = c.req.param('id')
    const raw = await c.req.json().catch(() => null)
    const parsed = SplitBodySchema.safeParse(raw)
    if (!parsed.success) return validationError(c, parsed.error)

    try {
      const result = await fg.splitCluster(clusterId, parsed.data.accountIds)
      return c.json(result)
    } catch (err) {
      return internalError(c, err)
    }
  })
}
