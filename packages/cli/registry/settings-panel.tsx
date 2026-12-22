'use client'

/**
 * SettingsPanel - Read-only view of your freemium-guard configuration.
 *
 * Install: npx freemium-guard add settings-panel
 *
 * This component is intentionally read-only. All configuration changes must
 * go through your server config (environment variables or resolveConfig()).
 * No write operations are performed by this component.
 *
 * Route consumed (read key):
 *   GET {apiBase}/config
 *   returns: { mode, appId, tierThresholds, creditPolicy }
 *   Note: add this route to your server to expose config to this panel.
 *   The built-in server does not expose a /config endpoint by default.
 */

import { useCallback, useEffect, useState } from 'react'

type Mode = 'shadow' | 'enforce'

interface TierThreshold {
  tier: string
  minScore: number
  maxScore: number
}

interface TierCreditRule {
  tier: string
  amount: number
  currency: string
  dailyCap: number | null
  modelTier: 'standard' | 'reduced' | 'cheapest' | null
}

interface ConfigData {
  mode: Mode
  appId: string
  tierThresholds: TierThreshold[]
  creditPolicy: TierCreditRule[]
}

export interface SettingsPanelProps {
  /** Base URL for your freemium-guard HTTP server, e.g. /api/fg or https://fg.myapp.com/v1 */
  apiBase?: string
  /** Authorization header value, e.g. "Bearer my_read_key" */
  authHeader?: string
}

function makeHeaders(authHeader?: string): HeadersInit {
  return authHeader ? { Authorization: authHeader } : {}
}

function ReadOnlyField({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="mt-1 text-sm font-medium">{value}</dd>
    </div>
  )
}

function SectionHeading({ children }: { children: string }) {
  return (
    <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide mb-3">
      {children}
    </h3>
  )
}

export function SettingsPanel({ apiBase = '/api/fg', authHeader }: SettingsPanelProps) {
  const [config, setConfig] = useState<ConfigData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const headers = makeHeaders(authHeader)
      const r = await fetch(`${apiBase}/config`, { headers })
      if (!r.ok) throw new Error(`Server returned ${r.status}`)
      setConfig((await r.json()) as ConfigData)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load config')
    } finally {
      setLoading(false)
    }
  }, [apiBase, authHeader])

  useEffect(() => {
    void load()
  }, [load])

  if (loading) {
    return (
      <div className="rounded-lg border bg-background p-6 text-sm text-muted-foreground">
        Loading settings...
      </div>
    )
  }

  if (error || !config) {
    return (
      <div
        role="alert"
        className="rounded-lg border border-destructive bg-background p-6 text-sm text-destructive"
      >
        {error ?? 'Could not load config'}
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
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold">Settings</h2>
        <span className="rounded-full px-2.5 py-0.5 text-xs font-medium border text-muted-foreground">
          Read-only
        </span>
      </div>

      <div
        role="note"
        className="rounded-lg border border-yellow-200 bg-yellow-50 px-4 py-3 text-sm text-yellow-800"
      >
        Configuration is managed through your server environment. To change these values, update
        your environment variables or resolveConfig() call and redeploy.
      </div>

      {/* General */}
      <div className="rounded-lg border bg-background p-4">
        <SectionHeading>General</SectionHeading>
        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3">
          <ReadOnlyField label="Mode" value={config.mode} />
          <ReadOnlyField label="App ID" value={config.appId} />
        </dl>
      </div>

      {/* Tier thresholds */}
      <div className="rounded-lg border bg-background p-4">
        <SectionHeading>Tier Thresholds</SectionHeading>
        {config.tierThresholds.length === 0 ? (
          <p className="text-sm text-muted-foreground">No tier thresholds configured.</p>
        ) : (
          <div className="overflow-hidden rounded-md border">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b bg-muted/40">
                  <th scope="col" className="px-4 py-2 text-left font-medium text-muted-foreground">
                    Tier
                  </th>
                  <th
                    scope="col"
                    className="px-4 py-2 text-right font-medium text-muted-foreground"
                  >
                    Min Score
                  </th>
                  <th
                    scope="col"
                    className="px-4 py-2 text-right font-medium text-muted-foreground"
                  >
                    Max Score
                  </th>
                </tr>
              </thead>
              <tbody>
                {config.tierThresholds.map((t) => (
                  <tr key={t.tier} className="border-b last:border-0">
                    <td className="px-4 py-2 font-medium">{t.tier}</td>
                    <td className="px-4 py-2 text-right tabular-nums text-muted-foreground">
                      {t.minScore}
                    </td>
                    <td className="px-4 py-2 text-right tabular-nums text-muted-foreground">
                      {t.maxScore}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Credit policy */}
      <div className="rounded-lg border bg-background p-4">
        <SectionHeading>Credit Policy</SectionHeading>
        {config.creditPolicy.length === 0 ? (
          <p className="text-sm text-muted-foreground">No credit policy rules configured.</p>
        ) : (
          <div className="overflow-hidden rounded-md border">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b bg-muted/40">
                  <th scope="col" className="px-4 py-2 text-left font-medium text-muted-foreground">
                    Tier
                  </th>
                  <th
                    scope="col"
                    className="px-4 py-2 text-right font-medium text-muted-foreground"
                  >
                    Amount
                  </th>
                  <th scope="col" className="px-4 py-2 text-left font-medium text-muted-foreground">
                    Currency
                  </th>
                  <th
                    scope="col"
                    className="px-4 py-2 text-right font-medium text-muted-foreground"
                  >
                    Daily Cap
                  </th>
                  <th scope="col" className="px-4 py-2 text-left font-medium text-muted-foreground">
                    Model Tier
                  </th>
                </tr>
              </thead>
              <tbody>
                {config.creditPolicy.map((rule) => (
                  <tr key={rule.tier} className="border-b last:border-0">
                    <td className="px-4 py-2 font-medium">{rule.tier}</td>
                    <td className="px-4 py-2 text-right tabular-nums">
                      {rule.amount.toLocaleString()}
                    </td>
                    <td className="px-4 py-2 text-muted-foreground">{rule.currency}</td>
                    <td className="px-4 py-2 text-right tabular-nums text-muted-foreground">
                      {rule.dailyCap != null ? rule.dailyCap.toLocaleString() : 'unlimited'}
                    </td>
                    <td className="px-4 py-2 text-muted-foreground">{rule.modelTier ?? '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
