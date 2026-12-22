'use client'

import { getFingerprint, init } from '@freemium-guard/browser-sdk'
import { ArrowCounterClockwise, Check } from '@phosphor-icons/react'
import { useEffect, useRef, useState } from 'react'
import { isRisky, reasonText, tierInfo, verdictWord } from '../lib/tiers'
import { Gauge } from './ui'

type Row = {
  id: string
  email: string
  createdAt: string
  tier: string
  score: number
  clusterId: string | null
  reasons: Array<{ code: string; points: number }>
  credits: number
  granted: number
  grantStatus: string
  frozen: boolean
}

type Device = {
  id: string
  hash: string | null
  browser: string
  timezone: string
  screen: string
  automated: boolean
}

const STEPS = [
  { title: 'Sign up', detail: 'Maya creates her first account' },
  { title: 'Sign up again', detail: 'New inbox, same laptop' },
  { title: 'Add the same card', detail: 'A card check on both accounts' },
]

function browserName(ua: string): string {
  const m = ua.match(/Edg\/(\d+)/)
    ? ['Edge', ua.match(/Edg\/(\d+)/)![1]]
    : ua.match(/Firefox\/(\d+)/)
      ? ['Firefox', ua.match(/Firefox\/(\d+)/)![1]]
      : ua.match(/Chrome\/(\d+)/)
        ? ['Chrome', ua.match(/Chrome\/(\d+)/)![1]]
        : ua.match(/Version\/(\d+).*Safari/)
          ? ['Safari', ua.match(/Version\/(\d+)/)![1]]
          : null
  return m ? `${m[0]} ${m[1]}` : 'Unknown'
}

function newSession(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8))
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

function Skeleton({ w = 80 }: { w?: number }) {
  return <span className="skeleton" style={{ width: w }} />
}

function caption(rows: Row[]): string {
  if (rows.length === 0)
    return 'Play someone farming your free credits. Every step runs the real engine on this machine.'
  const first = rows[0] as Row
  const copy = rows[1] as Row
  if (rows.length === 1)
    return `First account: score ${first.score}, ${tierInfo(first.tier).label.toLowerCase()}, ${first.granted.toLocaleString('en-US')} free credits.`
  if (!copy.clusterId)
    return `Same device and network add points, but weak clues never link accounts on their own. The copy scores ${copy.score} and gets ${copy.granted.toLocaleString('en-US')} credits${copy.grantStatus === 'pending' ? ' that wait 24 hours' : ''}.`
  return `The card links both accounts. The copy's ${copy.granted.toLocaleString('en-US')} credits are frozen and go back in 48 hours unless it appeals. Maya keeps her ${first.credits.toLocaleString('en-US')}.`
}

export function DemoPanel() {
  const [device, setDevice] = useState<Device | null>(null)
  const [rows, setRows] = useState<Row[]>([])
  const [busy, setBusy] = useState<number | null>(null)
  const [error, setError] = useState('')
  const session = useRef<string>('')

  useEffect(() => {
    session.current = sessionStorage.getItem('fg-demo') ?? newSession()
    sessionStorage.setItem('fg-demo', session.current)
    fetch('/api/demo/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'state', session: session.current }),
    })
      .then((r) => (r.ok ? r.json() : { accounts: [] }))
      .then((b) => setRows(b.accounts ?? []))
      .catch(() => {})
    ;(async () => {
      await init({ consent: true }).catch(() => {})
      const fp = await getFingerprint().catch(() => null)
      setDevice({
        id: fp ? `fp_${fp.hash.slice(0, 14)}` : 'unavailable',
        hash: fp?.hash ?? null,
        browser: browserName(navigator.userAgent),
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        screen: `${window.screen.width} × ${window.screen.height}`,
        automated: navigator.webdriver === true,
      })
    })()
  }, [])

  async function call(action: string) {
    const res = await fetch('/api/demo/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action,
        session: session.current,
        fingerprintHash: device?.hash ?? undefined,
      }),
    })
    const body = await res.json()
    if (!res.ok) throw new Error(body.error ?? `Request failed (${res.status})`)
    setRows(body.accounts)
  }

  async function run(step: number) {
    setError('')
    setBusy(step)
    try {
      await call(step === 2 ? 'card' : 'signup')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong')
    } finally {
      setBusy(null)
    }
  }

  async function reset() {
    setError('')
    await call('reset').catch(() => {})
  }

  const done = rows.length === 0 ? 0 : rows.length === 1 ? 1 : rows[1]?.clusterId ? 3 : 2
  const latest = rows.length ? (done === 3 ? rows[1] : rows[rows.length - 1]) : null
  const risky = latest ? isRisky(latest.tier) : false

  return (
    <div className="panel-shell" id="demo">
      <div className="panel grid lg:grid-cols-[minmax(0,1fr)_330px]">
        <div className="min-w-0 lg:border-r" style={{ borderColor: 'var(--border)' }}>
          {/* Visitor header */}
          <div
            className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-5 h-14 border-b"
            style={{ borderColor: 'var(--border)' }}
          >
            <p className="text-[15px] font-medium">
              Hello, visitor{' '}
              <span className="font-mono text-[14px]" style={{ color: 'var(--accent-ink)' }}>
                {device ? device.id : <Skeleton w={130} />}
              </span>
            </p>
            <span className="flex items-center gap-2 eyebrow">
              <span className="live-dot" /> Live from your browser
            </span>
          </div>
          <div
            className="grid grid-cols-2 md:grid-cols-4 border-b"
            style={{ borderColor: 'var(--border)' }}
          >
            {(
              [
                ['Browser', device?.browser],
                ['Timezone', device?.timezone],
                ['Screen', device?.screen],
                ['Automation', device ? (device.automated ? 'Detected' : 'None found') : undefined],
              ] as const
            ).map(([label, value], i) => (
              <div
                key={label}
                className={`cell ${i % 2 === 0 ? 'border-r' : 'md:border-r'} ${i < 2 ? 'border-b md:border-b-0' : ''} ${i === 3 ? 'md:border-r-0' : ''} ${label === 'Automation' && device ? (device.automated ? 'tint-risk' : 'tint-safe') : ''}`}
                style={{ borderColor: 'var(--border)' }}
              >
                <p className="cell-label">{label}</p>
                <div
                  className={`cell-value truncate ${label === 'Automation' && device ? (device.automated ? 'text-risk' : 'text-safe') : ''}`}
                >
                  {value ?? <Skeleton w={70} />}
                </div>
              </div>
            ))}
          </div>

          {/* Steps */}
          <p className="eyebrow px-4 sm:px-5 pt-4 pb-3">Try to farm the free credits</p>
          <div className="grid sm:grid-cols-3 gap-2 px-4 sm:px-5">
            {STEPS.map((s, i) => {
              const isDone = done > i
              const isNext = done === i
              return (
                <button
                  key={s.title}
                  type="button"
                  disabled={!isNext || busy !== null || !device}
                  onClick={() => run(i)}
                  className="text-left rounded-[8px] border px-3 py-2.5 transition-colors disabled:cursor-default"
                  style={{
                    borderColor: isNext ? 'var(--accent)' : 'var(--border)',
                    background: isNext
                      ? 'var(--accent-bg)'
                      : isDone
                        ? 'var(--surface)'
                        : 'var(--sunken)',
                    opacity: !isDone && !isNext ? 0.6 : 1,
                    cursor: isNext && busy === null ? 'pointer' : undefined,
                  }}
                >
                  <span
                    className="flex items-center justify-between font-mono text-[11px]"
                    style={{ color: isNext ? 'var(--accent-ink)' : 'var(--muted)' }}
                  >
                    STEP {i + 1}
                    {isDone && <Check size={13} weight="bold" color="var(--safe)" />}
                  </span>
                  <span className="mt-1 block text-[14px] font-medium">
                    {busy === i ? 'Running…' : s.title}
                  </span>
                  <span className="block text-[12.5px]" style={{ color: 'var(--muted)' }}>
                    {s.detail}
                  </span>
                </button>
              )
            })}
          </div>
          <p
            className="px-4 sm:px-5 pt-3 pb-4 text-[13.5px] min-h-[64px]"
            style={{ color: 'var(--text)' }}
            aria-live="polite"
          >
            {error ? <span className="text-risk">{error}</span> : caption(rows)}
          </p>

          {/* Accounts table */}
          <div className="border-t" style={{ borderColor: 'var(--border)' }}>
            <div
              className="hidden sm:grid grid-cols-[minmax(0,1.6fr)_70px_minmax(0,1fr)_minmax(0,1.2fr)] gap-3 px-4 sm:px-5 py-2.5 border-b cell-label"
              style={{ borderColor: 'var(--border)' }}
            >
              <span>Account</span>
              <span>Score</span>
              <span>Tier</span>
              <span>Free credits</span>
            </div>
            {rows.length === 0 ? (
              <div className="px-4 sm:px-5 py-6 text-[13px]" style={{ color: 'var(--muted)' }}>
                No accounts yet. Start with step 1.
              </div>
            ) : (
              rows.map((r, i) => {
                const frozen = r.grantStatus === 'frozen'
                return (
                  <div
                    key={r.id}
                    className={`rise grid grid-cols-2 sm:grid-cols-[minmax(0,1.6fr)_70px_minmax(0,1fr)_minmax(0,1.2fr)] gap-x-3 gap-y-1 items-center px-4 sm:px-5 py-3 ${i < rows.length - 1 ? 'border-b' : ''} ${frozen ? 'tint-risk' : ''}`}
                    style={{ borderColor: 'var(--border)' }}
                  >
                    <div className="col-span-2 sm:col-span-1 min-w-0">
                      <p className="font-mono text-[13px] truncate">{r.email}</p>
                      <p className="text-[12px]" style={{ color: 'var(--muted)' }}>
                        {i === 0 ? 'Oldest account' : 'Signed up later'}
                        {r.clusterId && <span className="text-risk"> · linked</span>}
                      </p>
                    </div>
                    <span className={`font-mono text-[14px] ${isRisky(r.tier) ? 'text-risk' : ''}`}>
                      <span className="sm:hidden cell-label mr-2">Score</span>
                      {r.score}
                    </span>
                    <span>
                      <span
                        className={`chip ${isRisky(r.tier) ? 'chip-risk' : r.tier === 'allow' ? 'chip-safe' : ''}`}
                      >
                        {tierInfo(r.tier).label}
                      </span>
                    </span>
                    <span className="col-span-2 sm:col-span-1 flex items-center gap-2 font-mono text-[13px]">
                      <span className={frozen ? 'text-risk' : ''}>
                        {r.granted.toLocaleString('en-US')}
                      </span>
                      <span
                        className={`chip ${frozen ? 'chip-risk' : r.grantStatus === 'released' ? 'chip-safe' : ''}`}
                      >
                        {frozen
                          ? 'frozen'
                          : r.grantStatus === 'pending'
                            ? 'waits 24h'
                            : r.grantStatus === 'released'
                              ? r.clusterId
                                ? 'kept'
                                : 'ready'
                              : r.grantStatus}
                      </span>
                    </span>
                  </div>
                )
              })
            )}
          </div>
        </div>

        {/* Verdict column */}
        <div
          className="flex flex-col items-center text-center px-6 py-8 border-t lg:border-t-0"
          style={{
            borderColor: 'var(--border)',
            background: risky ? 'var(--accent-bg)' : 'var(--sunken)',
          }}
        >
          <p className="eyebrow mb-3">
            {latest
              ? done === 3
                ? 'The copy, after the card check'
                : 'Latest sign-up'
              : 'Waiting for a sign-up'}
          </p>
          <Gauge score={latest ? latest.score : null} tier={latest?.tier} />
          {latest ? (
            <>
              <p className="mt-3 text-[17px] leading-snug">
                This looks like a{' '}
                <span
                  className={`chip text-[15px] ${risky || latest.tier === 'step_up' ? 'chip-risk' : latest.tier === 'allow' ? 'chip-safe' : ''}`}
                >
                  {verdictWord(latest.tier)}
                </span>{' '}
                user
              </p>
              <div className="mt-5 w-full text-left">
                {latest.reasons.length === 0 ? (
                  <p className="text-[13px] text-center" style={{ color: 'var(--muted)' }}>
                    No clue matched another account.
                  </p>
                ) : (
                  <>
                    {[...latest.reasons]
                      .sort((a, b) => b.points - a.points)
                      .slice(0, 4)
                      .map((r) => (
                        <div
                          key={r.code}
                          className="flex items-start justify-between gap-3 py-2 border-b"
                          style={{ borderColor: 'var(--border)' }}
                        >
                          <span className="text-[13px]">{reasonText(r)}</span>
                          <span className="font-mono text-[13px] text-risk">+{r.points}</span>
                        </div>
                      ))}
                    <p className="mt-2 text-[11.5px]" style={{ color: 'var(--muted)' }}>
                      Clues combine, so the points do not simply add up.
                    </p>
                  </>
                )}
              </div>
            </>
          ) : (
            <p
              className="mt-3 text-[15px] leading-snug max-w-[230px]"
              style={{ color: 'var(--text)' }}
            >
              Run step 1 and the engine scores the sign-up on the spot.
            </p>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 px-2 pt-2 pb-0.5">
        <p
          className="font-mono text-[10.5px] uppercase tracking-[0.06em]"
          style={{ color: 'var(--faint)' }}
        >
          Demo · real engine · data in memory
        </p>
        <button
          type="button"
          onClick={reset}
          className="flex items-center gap-1.5 font-mono text-[10.5px] uppercase tracking-[0.06em] link cursor-pointer"
        >
          <ArrowCounterClockwise size={11} weight="bold" /> Start over
        </button>
      </div>
    </div>
  )
}
