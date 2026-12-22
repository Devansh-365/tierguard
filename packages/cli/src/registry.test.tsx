/**
 * @vitest-environment happy-dom
 */

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ClusterViewer } from '../registry/cluster-viewer.js'
import { CreditLedger } from '../registry/credit-ledger.js'
import { ReviewQueue } from '../registry/review-queue.js'
import { SettingsPanel } from '../registry/settings-panel.js'

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

type FetchBody = Record<string, unknown>

function mockFetch(data: FetchBody, status = 200) {
  return vi.fn().mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(data),
  })
}

function mockFetchReject(message = 'Network error') {
  return vi.fn().mockRejectedValue(new Error(message))
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

// ---------------------------------------------------------------------------
// ReviewQueue
// ---------------------------------------------------------------------------

describe('ReviewQueue', () => {
  it('renders loading state', () => {
    vi.stubGlobal('fetch', vi.fn().mockReturnValue(new Promise(() => {})))
    render(<ReviewQueue />)
    expect(screen.getByText(/loading review queue/i)).toBeTruthy()
  })

  it('renders error state when fetch fails', async () => {
    vi.stubGlobal('fetch', mockFetchReject('Connection refused'))
    render(<ReviewQueue />)
    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeTruthy()
      expect(screen.getByText(/Connection refused/)).toBeTruthy()
    })
    expect(screen.getByRole('button', { name: /retry/i })).toBeTruthy()
  })

  it('renders empty state when no clusters returned', async () => {
    vi.stubGlobal('fetch', mockFetch({ clusters: [] }))
    render(<ReviewQueue />)
    await waitFor(() => {
      expect(screen.getByText(/no flagged or frozen clusters/i)).toBeTruthy()
    })
  })

  it('renders cluster rows with actions', async () => {
    const clusters = [
      {
        id: 'aaaabbbbccccdddd',
        status: 'flagged',
        memberCount: 12,
        maxScore: 85,
        frozenAt: null,
        createdAt: new Date().toISOString(),
      },
    ]
    // Both fetches (flagged + frozen) return something
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce({ ok: true, json: () => Promise.resolve({ clusters }) })
        .mockResolvedValueOnce({ ok: true, json: () => Promise.resolve({ clusters: [] }) }),
    )
    render(<ReviewQueue />)
    await waitFor(() => {
      expect(screen.getByText('aaaabbbb...')).toBeTruthy()
    })
    expect(screen.getByRole('button', { name: /approve cluster aaaabbbb/i })).toBeTruthy()
    expect(screen.getByRole('button', { name: /ban cluster aaaabbbb/i })).toBeTruthy()
    expect(screen.getByRole('button', { name: /split cluster aaaabbbb/i })).toBeTruthy()
  })

  it('ban action shows confirm dialog and cancel hides it', async () => {
    const clusters = [
      {
        id: 'aaaabbbbccccdddd',
        status: 'frozen',
        memberCount: 5,
        maxScore: 70,
        frozenAt: new Date().toISOString(),
        createdAt: new Date().toISOString(),
      },
    ]
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce({ ok: true, json: () => Promise.resolve({ clusters: [] }) })
        .mockResolvedValueOnce({ ok: true, json: () => Promise.resolve({ clusters }) }),
    )
    render(<ReviewQueue />)
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /ban cluster aaaabbbb/i })).toBeTruthy()
    })

    fireEvent.click(screen.getByRole('button', { name: /ban cluster aaaabbbb/i }))
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(screen.getByText(/cannot be undone/i)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /^cancel$/i }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('split confirm button is disabled when account input is empty', async () => {
    const clusters = [
      {
        id: 'aaaabbbbccccdddd',
        status: 'flagged',
        memberCount: 3,
        maxScore: 60,
        frozenAt: null,
        createdAt: new Date().toISOString(),
      },
    ]
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce({ ok: true, json: () => Promise.resolve({ clusters }) })
        .mockResolvedValueOnce({ ok: true, json: () => Promise.resolve({ clusters: [] }) }),
    )
    render(<ReviewQueue />)
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /split cluster aaaabbbb/i })).toBeTruthy()
    })

    fireEvent.click(screen.getByRole('button', { name: /split cluster aaaabbbb/i }))
    const confirmBtn = screen.getByRole('button', { name: /^confirm$/i })
    expect((confirmBtn as HTMLButtonElement).disabled).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// ClusterViewer
// ---------------------------------------------------------------------------

describe('ClusterViewer', () => {
  const clusterId = 'cluster-id-1234'

  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: false, status: 404, json: () => Promise.resolve({}) }),
    )
  })

  it('renders loading state', () => {
    vi.stubGlobal('fetch', vi.fn().mockReturnValue(new Promise(() => {})))
    render(<ClusterViewer clusterId={clusterId} />)
    expect(screen.getByText(/loading cluster/i)).toBeTruthy()
  })

  it('renders error state when cluster fetch fails', async () => {
    vi.stubGlobal('fetch', mockFetchReject('Timeout'))
    render(<ClusterViewer clusterId={clusterId} />)
    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeTruthy()
      expect(screen.getByText(/Timeout/)).toBeTruthy()
    })
  })

  it('renders error state when server returns non-ok', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: false, status: 404, json: () => Promise.resolve({}) }),
    )
    render(<ClusterViewer clusterId={clusterId} />)
    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeTruthy()
    })
  })

  it('renders cluster data with sections', async () => {
    const clusterData = {
      id: clusterId,
      appId: 'default',
      status: 'flagged',
      memberCount: 7,
      maxScore: 90,
      reviewedBy: null,
      reviewedAt: null,
      frozenAt: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve(clusterData) }),
    )
    render(<ClusterViewer clusterId={clusterId} />)
    await waitFor(() => {
      expect(screen.getByText(clusterId)).toBeTruthy()
    })
    expect(screen.getAllByText(/members/i).length).toBeGreaterThan(0)
    expect(screen.getByText(/shared clues/i)).toBeTruthy()
    expect(screen.getByText(/merge timeline/i)).toBeTruthy()
  })
})

// ---------------------------------------------------------------------------
// CreditLedger
// ---------------------------------------------------------------------------

describe('CreditLedger', () => {
  const accountId = 'acct_test_123'

  it('renders loading state', () => {
    vi.stubGlobal('fetch', vi.fn().mockReturnValue(new Promise(() => {})))
    render(<CreditLedger accountId={accountId} />)
    expect(screen.getByText(/loading credit ledger/i)).toBeTruthy()
  })

  it('renders error state when fetch fails', async () => {
    vi.stubGlobal('fetch', mockFetchReject('DNS failure'))
    render(<CreditLedger accountId={accountId} />)
    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeTruthy()
      expect(screen.getByText(/DNS failure/)).toBeTruthy()
    })
  })

  it('renders empty state when no grants returned', async () => {
    vi.stubGlobal('fetch', mockFetch({ grants: [] }))
    render(<CreditLedger accountId={accountId} />)
    await waitFor(() => {
      expect(screen.getByText(/no grants found/i)).toBeTruthy()
    })
  })

  it('renders grant rows', async () => {
    const grants = [
      {
        id: 'grant-aabbccdd-1234',
        appId: 'default',
        accountId,
        benefitType: 'credits',
        grantPeriod: '2026-12',
        amount: 1000,
        currency: 'USD',
        status: 'released',
        remaining: 850,
        dailyCap: 100,
        dailySpent: 20,
        modelTier: 'standard',
        releasedAt: new Date().toISOString(),
        frozenAt: null,
        clawbackAt: null,
        expiresAt: null,
        createdAt: new Date().toISOString(),
      },
    ]
    vi.stubGlobal('fetch', mockFetch({ grants }))
    render(<CreditLedger accountId={accountId} />)
    await waitFor(() => {
      expect(screen.getByText('credits')).toBeTruthy()
    })
    expect(screen.getByText('2026-12')).toBeTruthy()
  })

  it('unfreeze shows confirm dialog and cancel hides it', async () => {
    const grants = [
      {
        id: 'grant-frozen-1234',
        appId: 'default',
        accountId,
        benefitType: 'trial',
        grantPeriod: null,
        amount: 500,
        currency: 'USD',
        status: 'frozen',
        remaining: 300,
        dailyCap: null,
        dailySpent: 0,
        modelTier: null,
        releasedAt: null,
        frozenAt: new Date().toISOString(),
        clawbackAt: null,
        expiresAt: null,
        createdAt: new Date().toISOString(),
      },
    ]
    vi.stubGlobal('fetch', mockFetch({ grants }))
    render(<CreditLedger accountId={accountId} />)
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /unfreeze grant/i })).toBeTruthy()
    })

    fireEvent.click(screen.getByRole('button', { name: /unfreeze grant/i }))
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(screen.getByText(/unfreeze grant\?/i)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /^cancel$/i }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// SettingsPanel
// ---------------------------------------------------------------------------

describe('SettingsPanel', () => {
  it('renders loading state', () => {
    vi.stubGlobal('fetch', vi.fn().mockReturnValue(new Promise(() => {})))
    render(<SettingsPanel />)
    expect(screen.getByText(/loading settings/i)).toBeTruthy()
  })

  it('renders error state when fetch fails', async () => {
    vi.stubGlobal('fetch', mockFetchReject('Config not found'))
    render(<SettingsPanel />)
    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeTruthy()
      expect(screen.getByText(/Config not found/)).toBeTruthy()
    })
  })

  it('renders error state for non-ok response', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: false, status: 404, json: () => Promise.resolve({}) }),
    )
    render(<SettingsPanel />)
    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeTruthy()
    })
  })

  it('renders config data with read-only note', async () => {
    const config = {
      mode: 'shadow',
      appId: 'my-app',
      tierThresholds: [
        { tier: 'allow', minScore: 0, maxScore: 40 },
        { tier: 'hold', minScore: 41, maxScore: 70 },
        { tier: 'deny', minScore: 71, maxScore: 100 },
      ],
      creditPolicy: [
        { tier: 'allow', amount: 1000, currency: 'USD', dailyCap: 100, modelTier: 'standard' },
      ],
    }
    vi.stubGlobal('fetch', mockFetch(config))
    render(<SettingsPanel />)
    await waitFor(() => {
      expect(screen.getByText('shadow')).toBeTruthy()
    })
    expect(screen.getByText('my-app')).toBeTruthy()
    expect(screen.getByText(/read-only/i)).toBeTruthy()
    expect(screen.getByText(/configuration is managed through/i)).toBeTruthy()
  })

  it('renders empty sections when arrays are empty', async () => {
    const config = {
      mode: 'enforce',
      appId: 'default',
      tierThresholds: [],
      creditPolicy: [],
    }
    vi.stubGlobal('fetch', mockFetch(config))
    render(<SettingsPanel />)
    await waitFor(() => {
      expect(screen.getByText('enforce')).toBeTruthy()
    })
    expect(screen.getByText(/no tier thresholds configured/i)).toBeTruthy()
    expect(screen.getByText(/no credit policy rules configured/i)).toBeTruthy()
  })
})
