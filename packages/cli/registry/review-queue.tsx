'use client'

/**
 * ReviewQueue - Admin review queue for flagged and frozen clusters.
 *
 * Install: npx freemium-guard add review-queue
 *
 * Routes consumed (read key):
 *   GET  {apiBase}/clusters?status=flagged
 *   GET  {apiBase}/clusters?status=frozen
 *
 * Routes consumed (write key):
 *   POST {apiBase}/clusters/:id/split   body: { accountIds: string[] }
 *
 * Custom routes to add to your server for approve/ban:
 *   POST {apiBase}/clusters/:id/approve
 *   POST {apiBase}/clusters/:id/ban
 */

import { useCallback, useEffect, useState } from 'react'

type ClusterStatus = 'active' | 'flagged' | 'frozen' | 'reviewed' | 'banned' | 'approved'

interface ClusterRow {
  id: string
  status: ClusterStatus
  memberCount: number
  maxScore: number | null
  frozenAt: string | null
  createdAt: string
}

type PendingAction =
  | { type: 'approve'; cluster: ClusterRow }
  | { type: 'ban'; cluster: ClusterRow }
  | { type: 'split'; cluster: ClusterRow }

export interface ReviewQueueProps {
  /** Base URL for your freemium-guard HTTP server, e.g. /api/fg or https://fg.myapp.com/v1 */
  apiBase?: string
  /** Authorization header value, e.g. "Bearer my_write_key" */
  authHeader?: string
}

function makeHeaders(authHeader?: string): HeadersInit {
  return authHeader
    ? { Authorization: authHeader, 'Content-Type': 'application/json' }
    : { 'Content-Type': 'application/json' }
}

function StatusBadge({ status }: { status: ClusterStatus }) {
  const cls: Record<ClusterStatus, string> = {
    active: 'bg-green-100 text-green-800',
    flagged: 'bg-yellow-100 text-yellow-800',
    frozen: 'bg-blue-100 text-blue-800',
    reviewed: 'bg-muted text-muted-foreground',
    banned: 'bg-red-100 text-red-800',
    approved: 'bg-emerald-100 text-emerald-800',
  }
  return (
    <span className={`inline-flex rounded px-1.5 py-0.5 text-xs font-medium ${cls[status]}`}>
      {status}
    </span>
  )
}

interface ConfirmDialogProps {
  action: PendingAction
  splitInput: string
  onSplitChange: (v: string) => void
  onConfirm: () => void
  onCancel: () => void
  working: boolean
}

function ConfirmDialog({
  action,
  splitInput,
  onSplitChange,
  onConfirm,
  onCancel,
  working,
}: ConfirmDialogProps) {
  const shortId = action.cluster.id.slice(0, 8)
  const disableConfirm = working || (action.type === 'split' && !splitInput.trim())

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="rq-confirm-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
    >
      <div className="w-full max-w-md rounded-lg border bg-background p-6 shadow-lg space-y-4">
        <h3 id="rq-confirm-title" className="text-base font-semibold">
          {action.type === 'approve' && `Approve cluster ${shortId}...?`}
          {action.type === 'ban' && `Ban cluster ${shortId}?`}
          {action.type === 'split' && `Split cluster ${shortId}`}
        </h3>

        {action.type === 'approve' && (
          <p className="text-sm text-muted-foreground">
            This cluster will be marked as approved and removed from the review queue.
          </p>
        )}

        {action.type === 'ban' && (
          <p className="text-sm text-muted-foreground">
            All accounts in this cluster will be banned. This cannot be undone without direct
            database access.
          </p>
        )}

        {action.type === 'split' && (
          <div className="space-y-2">
            <label htmlFor="rq-split-accounts" className="block text-sm font-medium">
              Account IDs to move out (comma-separated)
            </label>
            <input
              id="rq-split-accounts"
              type="text"
              value={splitInput}
              onChange={(e) => onSplitChange(e.target.value)}
              placeholder="acct_abc123, acct_def456"
              className={
                'w-full rounded border bg-background px-3 py-2 text-sm ' +
                'focus:outline-none focus-visible:ring-2 focus-visible:ring-ring'
              }
            />
            <p className="text-xs text-muted-foreground">
              These accounts move into a new cluster. The original cluster keeps the rest.
            </p>
          </div>
        )}

        <div className="flex justify-end gap-3 pt-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={working}
            className={
              'rounded px-4 py-2 text-sm font-medium border hover:bg-muted/40 ' +
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50'
            }
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={disableConfirm}
            className={
              'rounded px-4 py-2 text-sm font-medium bg-primary text-primary-foreground ' +
              'hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 ' +
              'focus-visible:ring-ring disabled:opacity-50'
            }
          >
            {working ? 'Working...' : 'Confirm'}
          </button>
        </div>
      </div>
    </div>
  )
}

export function ReviewQueue({ apiBase = '/api/fg', authHeader }: ReviewQueueProps) {
  const [clusters, setClusters] = useState<ClusterRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null)
  const [splitInput, setSplitInput] = useState('')
  const [working, setWorking] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const headers = makeHeaders(authHeader)
      type ListResp = { clusters?: ClusterRow[] }
      const [r1, r2] = await Promise.all([
        fetch(`${apiBase}/clusters?status=flagged`, { headers }),
        fetch(`${apiBase}/clusters?status=frozen`, { headers }),
      ])
      const [d1, d2] = (await Promise.all([r1.json(), r2.json()])) as [ListResp, ListResp]
      const all = [...(d1.clusters ?? []), ...(d2.clusters ?? [])]
      const seen = new Set<string>()
      setClusters(
        all.filter((c) => {
          if (seen.has(c.id)) return false
          seen.add(c.id)
          return true
        }),
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load clusters')
    } finally {
      setLoading(false)
    }
  }, [apiBase, authHeader])

  useEffect(() => {
    void load()
  }, [load])

  const executeAction = async () => {
    if (!pendingAction) return
    setWorking(true)
    setError(null)
    try {
      const headers = makeHeaders(authHeader)
      if (pendingAction.type === 'split') {
        const accountIds = splitInput
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
        await fetch(`${apiBase}/clusters/${pendingAction.cluster.id}/split`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ accountIds }),
        })
      } else {
        await fetch(`${apiBase}/clusters/${pendingAction.cluster.id}/${pendingAction.type}`, {
          method: 'POST',
          headers,
        })
      }
      setPendingAction(null)
      setSplitInput('')
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed')
    } finally {
      setWorking(false)
    }
  }

  const cancelAction = () => {
    setPendingAction(null)
    setSplitInput('')
  }

  if (loading) {
    return (
      <div className="rounded-lg border bg-background p-6 text-sm text-muted-foreground">
        Loading review queue...
      </div>
    )
  }

  if (error && !pendingAction) {
    return (
      <div
        role="alert"
        className="rounded-lg border border-destructive bg-background p-6 text-sm text-destructive"
      >
        {error}
        <button
          type="button"
          onClick={() => void load()}
          className="ml-4 underline focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          Retry
        </button>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold">Review Queue</h2>
        <span className="text-sm text-muted-foreground">{clusters.length} pending</span>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded border border-destructive p-3 text-sm text-destructive"
        >
          {error}
        </div>
      )}

      {clusters.length === 0 ? (
        <div className="rounded-lg border bg-background p-8 text-center text-sm text-muted-foreground">
          No flagged or frozen clusters. All clear.
        </div>
      ) : (
        <div className="rounded-lg border bg-background overflow-hidden">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-muted/40">
                <th scope="col" className="px-4 py-3 text-left font-medium text-muted-foreground">
                  Cluster ID
                </th>
                <th scope="col" className="px-4 py-3 text-left font-medium text-muted-foreground">
                  Status
                </th>
                <th scope="col" className="px-4 py-3 text-right font-medium text-muted-foreground">
                  Members
                </th>
                <th scope="col" className="px-4 py-3 text-right font-medium text-muted-foreground">
                  Max Score
                </th>
                <th scope="col" className="px-4 py-3 text-left font-medium text-muted-foreground">
                  Frozen At
                </th>
                <th scope="col" className="px-4 py-3 text-left font-medium text-muted-foreground">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody>
              {clusters.map((cluster) => (
                <tr key={cluster.id} className="border-b last:border-0 hover:bg-muted/20">
                  <td className="px-4 py-3 font-mono text-xs text-muted-foreground">
                    {cluster.id.slice(0, 8)}...
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge status={cluster.status} />
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">{cluster.memberCount}</td>
                  <td className="px-4 py-3 text-right tabular-nums">
                    {cluster.maxScore != null ? cluster.maxScore : '-'}
                  </td>
                  <td className="px-4 py-3 text-muted-foreground text-xs">
                    {cluster.frozenAt ? new Date(cluster.frozenAt).toLocaleDateString() : '-'}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => setPendingAction({ type: 'approve', cluster })}
                        aria-label={`Approve cluster ${cluster.id.slice(0, 8)}`}
                        className={
                          'rounded px-2 py-1 text-xs font-medium bg-green-100 text-green-800 ' +
                          'hover:bg-green-200 focus-visible:outline-none focus-visible:ring-2 ' +
                          'focus-visible:ring-ring'
                        }
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        onClick={() => setPendingAction({ type: 'ban', cluster })}
                        aria-label={`Ban cluster ${cluster.id.slice(0, 8)}`}
                        className={
                          'rounded px-2 py-1 text-xs font-medium bg-red-100 text-red-800 ' +
                          'hover:bg-red-200 focus-visible:outline-none focus-visible:ring-2 ' +
                          'focus-visible:ring-ring'
                        }
                      >
                        Ban
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSplitInput('')
                          setPendingAction({ type: 'split', cluster })
                        }}
                        aria-label={`Split cluster ${cluster.id.slice(0, 8)}`}
                        className={
                          'rounded px-2 py-1 text-xs font-medium bg-yellow-100 text-yellow-800 ' +
                          'hover:bg-yellow-200 focus-visible:outline-none focus-visible:ring-2 ' +
                          'focus-visible:ring-ring'
                        }
                      >
                        Split
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {pendingAction && (
        <ConfirmDialog
          action={pendingAction}
          splitInput={splitInput}
          onSplitChange={setSplitInput}
          onConfirm={() => void executeAction()}
          onCancel={cancelAction}
          working={working}
        />
      )}
    </div>
  )
}
