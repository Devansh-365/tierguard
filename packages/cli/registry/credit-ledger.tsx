'use client'

/**
 * CreditLedger - Grant history and spend for a single account.
 *
 * Install: npx freemium-guard add credit-ledger
 *
 * Routes consumed (read key):
 *   GET {apiBase}/grants?accountId={accountId}
 *   returns: { grants: Grant[] }
 *   Note: add this route to your server (the built-in server exposes grant
 *   operations but not a per-account listing endpoint).
 *
 * Routes consumed (write key):
 *   POST {apiBase}/grants/:id/unfreeze
 */

import { useCallback, useEffect, useState } from 'react'

type GrantStatus = 'pending' | 'released' | 'consumed' | 'expired' | 'frozen' | 'clawed_back'

interface GrantRow {
  id: string
  appId: string
  accountId: string
  benefitType: string
  grantPeriod: string | null
  amount: number
  currency: string
  status: GrantStatus
  remaining: number
  dailyCap: number | null
  dailySpent: number
  modelTier: 'standard' | 'reduced' | 'cheapest' | null
  releasedAt: string | null
  frozenAt: string | null
  clawbackAt: string | null
  expiresAt: string | null
  createdAt: string
}

export interface CreditLedgerProps {
  accountId: string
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

function GrantStatusBadge({ status }: { status: GrantStatus }) {
  const cls: Record<GrantStatus, string> = {
    pending: 'bg-yellow-100 text-yellow-800',
    released: 'bg-green-100 text-green-800',
    consumed: 'bg-muted text-muted-foreground',
    expired: 'bg-muted text-muted-foreground',
    frozen: 'bg-blue-100 text-blue-800',
    clawed_back: 'bg-red-100 text-red-800',
  }
  return (
    <span className={`inline-flex rounded px-1.5 py-0.5 text-xs font-medium ${cls[status]}`}>
      {status.replace('_', ' ')}
    </span>
  )
}

interface UnfreezeDialogProps {
  grant: GrantRow
  onConfirm: () => void
  onCancel: () => void
  working: boolean
}

function UnfreezeDialog({ grant, onConfirm, onCancel, working }: UnfreezeDialogProps) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="cl-unfreeze-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
    >
      <div className="w-full max-w-sm rounded-lg border bg-background p-6 shadow-lg space-y-4">
        <h3 id="cl-unfreeze-title" className="text-base font-semibold">
          Unfreeze grant?
        </h3>
        <p className="text-sm text-muted-foreground">
          Grant <span className="font-mono">{grant.id.slice(0, 8)}...</span> ({grant.benefitType},{' '}
          {grant.remaining} remaining) will be moved back to released status and become spendable.
        </p>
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
            disabled={working}
            className={
              'rounded px-4 py-2 text-sm font-medium bg-primary text-primary-foreground ' +
              'hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 ' +
              'focus-visible:ring-ring disabled:opacity-50'
            }
          >
            {working ? 'Unfreezing...' : 'Unfreeze'}
          </button>
        </div>
      </div>
    </div>
  )
}

export function CreditLedger({ accountId, apiBase = '/api/fg', authHeader }: CreditLedgerProps) {
  const [grants, setGrants] = useState<GrantRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [pendingUnfreeze, setPendingUnfreeze] = useState<GrantRow | null>(null)
  const [working, setWorking] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const headers = makeHeaders(authHeader)
      const r = await fetch(`${apiBase}/grants?accountId=${encodeURIComponent(accountId)}`, {
        headers,
      })
      if (!r.ok) throw new Error(`Server returned ${r.status}`)
      const data = (await r.json()) as { grants?: GrantRow[] }
      setGrants(data.grants ?? [])
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load grants')
    } finally {
      setLoading(false)
    }
  }, [accountId, apiBase, authHeader])

  useEffect(() => {
    void load()
  }, [load])

  const executeUnfreeze = async () => {
    if (!pendingUnfreeze) return
    setWorking(true)
    setError(null)
    try {
      const headers = makeHeaders(authHeader)
      const r = await fetch(`${apiBase}/grants/${pendingUnfreeze.id}/unfreeze`, {
        method: 'POST',
        headers,
      })
      if (!r.ok) throw new Error(`Server returned ${r.status}`)
      setPendingUnfreeze(null)
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unfreeze failed')
    } finally {
      setWorking(false)
    }
  }

  const totals = grants.reduce(
    (acc, g) => {
      acc.total += g.amount
      acc.remaining += g.remaining
      acc.dailySpent += g.dailySpent
      return acc
    },
    { total: 0, remaining: 0, dailySpent: 0 },
  )

  if (loading) {
    return (
      <div className="rounded-lg border bg-background p-6 text-sm text-muted-foreground">
        Loading credit ledger...
      </div>
    )
  }

  if (error && !pendingUnfreeze) {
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
        <h2 className="text-lg font-semibold">Credit Ledger</h2>
        <span className="font-mono text-xs text-muted-foreground">{accountId}</span>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded border border-destructive p-3 text-sm text-destructive"
        >
          {error}
        </div>
      )}

      {/* Summary row */}
      {grants.length > 0 && (
        <div className="grid grid-cols-3 gap-4">
          {(
            [
              { label: 'Total Granted', value: totals.total.toLocaleString() },
              { label: 'Remaining', value: totals.remaining.toLocaleString() },
              { label: 'Spent Today', value: totals.dailySpent.toLocaleString() },
            ] satisfies { label: string; value: string }[]
          ).map(({ label, value }) => (
            <div key={label} className="rounded-lg border bg-background p-3">
              <p className="text-xs text-muted-foreground">{label}</p>
              <p className="mt-1 text-sm font-semibold tabular-nums">{value}</p>
            </div>
          ))}
        </div>
      )}

      {grants.length === 0 ? (
        <div className="rounded-lg border bg-background p-8 text-center text-sm text-muted-foreground">
          No grants found for this account.
        </div>
      ) : (
        <div className="rounded-lg border bg-background overflow-hidden">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-muted/40">
                <th scope="col" className="px-4 py-3 text-left font-medium text-muted-foreground">
                  ID
                </th>
                <th scope="col" className="px-4 py-3 text-left font-medium text-muted-foreground">
                  Type
                </th>
                <th scope="col" className="px-4 py-3 text-left font-medium text-muted-foreground">
                  Period
                </th>
                <th scope="col" className="px-4 py-3 text-right font-medium text-muted-foreground">
                  Amount
                </th>
                <th scope="col" className="px-4 py-3 text-right font-medium text-muted-foreground">
                  Remaining
                </th>
                <th scope="col" className="px-4 py-3 text-right font-medium text-muted-foreground">
                  Daily Spent
                </th>
                <th scope="col" className="px-4 py-3 text-left font-medium text-muted-foreground">
                  Status
                </th>
                <th scope="col" className="px-4 py-3 text-left font-medium text-muted-foreground">
                  Tier
                </th>
                <th scope="col" className="px-4 py-3 text-left font-medium text-muted-foreground">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody>
              {grants.map((grant) => (
                <tr key={grant.id} className="border-b last:border-0 hover:bg-muted/20">
                  <td className="px-4 py-3 font-mono text-xs text-muted-foreground">
                    {grant.id.slice(0, 8)}...
                  </td>
                  <td className="px-4 py-3">{grant.benefitType}</td>
                  <td className="px-4 py-3 text-muted-foreground">
                    {grant.grantPeriod ?? 'one-time'}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">
                    {grant.amount.toLocaleString()}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">
                    {grant.remaining.toLocaleString()}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">
                    {grant.dailySpent.toLocaleString()}
                    {grant.dailyCap != null && (
                      <span className="text-muted-foreground"> / {grant.dailyCap}</span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <GrantStatusBadge status={grant.status} />
                  </td>
                  <td className="px-4 py-3 text-muted-foreground text-xs">
                    {grant.modelTier ?? '-'}
                  </td>
                  <td className="px-4 py-3">
                    {grant.status === 'frozen' && (
                      <button
                        type="button"
                        onClick={() => setPendingUnfreeze(grant)}
                        aria-label={`Unfreeze grant ${grant.id.slice(0, 8)}`}
                        className={
                          'rounded px-2 py-1 text-xs font-medium bg-blue-100 text-blue-800 ' +
                          'hover:bg-blue-200 focus-visible:outline-none focus-visible:ring-2 ' +
                          'focus-visible:ring-ring'
                        }
                      >
                        Unfreeze
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {pendingUnfreeze && (
        <UnfreezeDialog
          grant={pendingUnfreeze}
          onConfirm={() => void executeUnfreeze()}
          onCancel={() => setPendingUnfreeze(null)}
          working={working}
        />
      )}
    </div>
  )
}
