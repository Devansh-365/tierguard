/**
 * ReviewQueue - Admin component for reviewing flagged/frozen clusters.
 *
 * Copied into your project by: npx freemium-guard add review-queue
 *
 * This component calls your freemium-guard API server routes.
 * Customize the fetch URLs to match your app's routing.
 *
 * WP13 will fill the full implementation. This is the placeholder
 * that ships with v0.1.0 to verify the `fg add` mechanism works.
 */

'use client'

import { useEffect, useState } from 'react'

interface Cluster {
  id: string
  status: string
  memberCount: number
  maxScore: number | null
  frozenAt: string | null
}

interface ReviewQueueProps {
  apiBase?: string
}

export function ReviewQueue({ apiBase = '/api/fg' }: ReviewQueueProps) {
  const [clusters, setClusters] = useState<Cluster[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    setLoading(true)
    fetch(`${apiBase}/clusters?status=flagged`)
      .then((r) => r.json())
      .then((data: { data?: Cluster[] }) => {
        setClusters(data.data ?? [])
        setLoading(false)
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'Failed to load clusters')
        setLoading(false)
      })
  }, [apiBase])

  if (loading) return <p style={{ fontFamily: 'sans-serif' }}>Loading review queue...</p>
  if (error) return <p style={{ color: 'red', fontFamily: 'sans-serif' }}>Error: {error}</p>

  return (
    <div style={{ fontFamily: 'sans-serif', maxWidth: 800 }}>
      <h2 style={{ fontSize: 18, marginBottom: 12 }}>Flagged Clusters ({clusters.length})</h2>
      {clusters.length === 0 ? (
        <p style={{ color: '#666' }}>No flagged clusters. All clear.</p>
      ) : (
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
          <thead>
            <tr style={{ background: '#f5f5f5' }}>
              <th style={th}>Cluster ID</th>
              <th style={th}>Status</th>
              <th style={th}>Members</th>
              <th style={th}>Max Score</th>
              <th style={th}>Frozen At</th>
              <th style={th}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {clusters.map((c) => (
              <tr key={c.id} style={{ borderBottom: '1px solid #eee' }}>
                <td style={td}>{c.id.slice(0, 8)}...</td>
                <td style={td}>
                  <span
                    style={{
                      padding: '2px 8px',
                      borderRadius: 4,
                      background: c.status === 'flagged' ? '#fff3cd' : '#fce8e8',
                      color: c.status === 'flagged' ? '#856404' : '#c62828',
                      fontSize: 12,
                    }}
                  >
                    {c.status}
                  </span>
                </td>
                <td style={td}>{c.memberCount}</td>
                <td style={td}>{c.maxScore ?? '-'}</td>
                <td style={td}>{c.frozenAt ? new Date(c.frozenAt).toLocaleDateString() : '-'}</td>
                <td style={td}>
                  <button
                    type="button"
                    style={btn}
                    onClick={() =>
                      fetch(`${apiBase}/clusters/${c.id}/approve`, { method: 'POST' })
                        .then(() => setClusters((prev) => prev.filter((x) => x.id !== c.id)))
                        .catch(console.error)
                    }
                  >
                    Approve
                  </button>{' '}
                  <button
                    type="button"
                    style={{ ...btn, background: '#dc3545', color: '#fff' }}
                    onClick={() =>
                      fetch(`${apiBase}/clusters/${c.id}/ban`, { method: 'POST' })
                        .then(() => setClusters((prev) => prev.filter((x) => x.id !== c.id)))
                        .catch(console.error)
                    }
                  >
                    Ban
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}

const th: React.CSSProperties = {
  padding: '8px 12px',
  textAlign: 'left',
  fontWeight: 600,
  borderBottom: '2px solid #ddd',
}

const td: React.CSSProperties = {
  padding: '8px 12px',
  verticalAlign: 'middle',
}

const btn: React.CSSProperties = {
  padding: '4px 10px',
  border: 'none',
  borderRadius: 4,
  cursor: 'pointer',
  background: '#28a745',
  color: '#fff',
  fontSize: 12,
}
