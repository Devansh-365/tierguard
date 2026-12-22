'use client'

/**
 * ClusterViewer - Detailed view of a single cluster with members, signals and timeline.
 *
 * Install: npx freemium-guard add cluster-viewer
 *
 * Routes consumed (read key):
 *   GET {apiBase}/clusters/:id
 *
 * Optional supplementary routes (add to your server to populate signals and timeline):
 *   GET {apiBase}/clusters/:id/members   returns: { members: string[] }
 *   GET {apiBase}/clusters/:id/signals   returns: { signals: SignalClue[] }
 *   GET {apiBase}/clusters/:id/merges    returns: { merges: MergeEntry[] }
 */

import { useCallback, useEffect, useState } from 'react'

type ClusterStatus = 'active' | 'flagged' | 'frozen' | 'reviewed' | 'banned' | 'approved'

interface ClusterDetail {
  id: string
  appId: string
  status: ClusterStatus
  memberCount: number
  maxScore: number | null
  reviewedBy: string | null
  reviewedAt: string | null
  frozenAt: string | null
  createdAt: string
  updatedAt: string
}

/** Signal clue returned by /clusters/:id/signals (implement in your server). */
export interface SignalClue {
  type: string
  strength: 'strong' | 'weak'
  reason: string
  count: number
}

/** Merge log entry returned by /clusters/:id/merges (implement in your server). */
export interface MergeEntry {
  id: string
  clusterA: string
  clusterB: string
  mergedInto: string
  triggerSignal: string
  mergedAt: string
  recheckedAt: string | null
}

export interface ClusterViewerProps {
  clusterId: string
  /** Base URL for your freemium-guard HTTP server, e.g. /api/fg or https://fg.myapp.com/v1 */
  apiBase?: string
  /** Authorization header value, e.g. "Bearer my_read_key" */
  authHeader?: string
}

function makeHeaders(authHeader?: string): HeadersInit {
  return authHeader ? { Authorization: authHeader } : {}
}

async function tryFetch<T>(url: string, headers: HeadersInit): Promise<T | null> {
  try {
    const r = await fetch(url, { headers })
    if (!r.ok) return null
    return (await r.json()) as T
  } catch {
    return null
  }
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

function SectionHeading({ children }: { children: string }) {
  return (
    <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide mb-2">
      {children}
    </h3>
  )
}

export function ClusterViewer({ clusterId, apiBase = '/api/fg', authHeader }: ClusterViewerProps) {
  const [cluster, setCluster] = useState<ClusterDetail | null>(null)
  const [members, setMembers] = useState<string[] | null>(null)
  const [signals, setSignals] = useState<SignalClue[] | null>(null)
  const [merges, setMerges] = useState<MergeEntry[] | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const headers = makeHeaders(authHeader)
      const r = await fetch(`${apiBase}/clusters/${clusterId}`, { headers })
      if (!r.ok) throw new Error(`Server returned ${r.status}`)
      setCluster((await r.json()) as ClusterDetail)

      const [mem, sig, mrg] = await Promise.all([
        tryFetch<{ members?: string[] }>(`${apiBase}/clusters/${clusterId}/members`, headers),
        tryFetch<{ signals?: SignalClue[] }>(`${apiBase}/clusters/${clusterId}/signals`, headers),
        tryFetch<{ merges?: MergeEntry[] }>(`${apiBase}/clusters/${clusterId}/merges`, headers),
      ])
      setMembers(mem?.members ?? null)
      setSignals(sig?.signals ?? null)
      setMerges(mrg?.merges ?? null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load cluster')
    } finally {
      setLoading(false)
    }
  }, [clusterId, apiBase, authHeader])

  useEffect(() => {
    void load()
  }, [load])

  if (loading) {
    return (
      <div className="rounded-lg border bg-background p-6 text-sm text-muted-foreground">
        Loading cluster...
      </div>
    )
  }

  if (error || !cluster) {
    return (
      <div
        role="alert"
        className="rounded-lg border border-destructive bg-background p-6 text-sm text-destructive"
      >
        {error ?? 'Cluster not found'}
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
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-start justify-between">
        <div>
          <h2 className="text-lg font-semibold font-mono">{cluster.id}</h2>
          <p className="text-xs text-muted-foreground mt-0.5">App: {cluster.appId}</p>
        </div>
        <StatusBadge status={cluster.status} />
      </div>

      {/* Stats */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        {(
          [
            { label: 'Members', value: cluster.memberCount.toString() },
            {
              label: 'Max Score',
              value: cluster.maxScore != null ? cluster.maxScore.toString() : '-',
            },
            {
              label: 'Frozen At',
              value: cluster.frozenAt ? new Date(cluster.frozenAt).toLocaleDateString() : '-',
            },
            {
              label: 'Reviewed By',
              value: cluster.reviewedBy ?? '-',
            },
          ] satisfies { label: string; value: string }[]
        ).map(({ label, value }) => (
          <div key={label} className="rounded-lg border bg-background p-3">
            <p className="text-xs text-muted-foreground">{label}</p>
            <p className="mt-1 text-sm font-medium tabular-nums">{value}</p>
          </div>
        ))}
      </div>

      {/* Members */}
      <div>
        <SectionHeading>Members</SectionHeading>
        {members === null ? (
          <p className="text-sm text-muted-foreground">
            Member list unavailable. Add a GET /clusters/:id/members route to your server.
          </p>
        ) : members.length === 0 ? (
          <p className="text-sm text-muted-foreground">No members found.</p>
        ) : (
          <ul className="space-y-1" aria-label="Cluster members">
            {members.map((id) => (
              <li key={id} className="font-mono text-xs text-muted-foreground">
                {id}
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Signals */}
      <div>
        <SectionHeading>Shared Clues</SectionHeading>
        {signals === null ? (
          <p className="text-sm text-muted-foreground">
            Signal data unavailable. Add a GET /clusters/:id/signals route to your server.
          </p>
        ) : signals.length === 0 ? (
          <p className="text-sm text-muted-foreground">No shared signals recorded.</p>
        ) : (
          <div className="space-y-2">
            {signals.map((sig) => (
              <div
                key={`${sig.type}:${sig.strength}`}
                className="flex items-start gap-3 rounded-lg border bg-background p-3 text-sm"
              >
                <span
                  className={
                    sig.strength === 'strong'
                      ? 'inline-flex rounded px-1.5 py-0.5 text-xs font-medium bg-orange-100 text-orange-800'
                      : 'inline-flex rounded px-1.5 py-0.5 text-xs font-medium bg-muted text-muted-foreground'
                  }
                >
                  {sig.strength}
                </span>
                <div className="flex-1">
                  <span className="font-medium">{sig.type}</span>
                  <span className="text-muted-foreground"> x{sig.count}</span>
                  <p className="text-xs text-muted-foreground mt-0.5">{sig.reason}</p>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Timeline */}
      <div>
        <SectionHeading>Merge Timeline</SectionHeading>
        {merges === null ? (
          <p className="text-sm text-muted-foreground">
            Merge history unavailable. Add a GET /clusters/:id/merges route to your server.
          </p>
        ) : merges.length === 0 ? (
          <p className="text-sm text-muted-foreground">No merges recorded for this cluster.</p>
        ) : (
          <ol className="space-y-3" aria-label="Merge timeline">
            {merges.map((m) => (
              <li key={m.id} className="flex gap-3 text-sm">
                <time
                  dateTime={m.mergedAt}
                  className="w-24 shrink-0 text-xs text-muted-foreground tabular-nums pt-0.5"
                >
                  {new Date(m.mergedAt).toLocaleDateString()}
                </time>
                <div>
                  <p>
                    <span className="font-mono text-xs">{m.clusterA.slice(0, 8)}</span>
                    <span className="text-muted-foreground"> merged with </span>
                    <span className="font-mono text-xs">{m.clusterB.slice(0, 8)}</span>
                  </p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Signal: {m.triggerSignal}
                    {m.recheckedAt ? (
                      <span className="ml-2 text-green-700">rechecked</span>
                    ) : (
                      <span className="ml-2 text-yellow-700">pending recheck</span>
                    )}
                  </p>
                </div>
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  )
}
