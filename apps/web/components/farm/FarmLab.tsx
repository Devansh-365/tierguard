'use client'

import {
  ArrowCounterClockwise,
  CreditCard,
  Desktop,
  DeviceMobile,
  Envelope,
  Play,
  Plus,
  WifiHigh,
} from '@phosphor-icons/react'
import { getFingerprint, init } from '@tierguard/browser-sdk'
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react'
import { emailFor, MAX_SIGNUPS, type Signup } from '../../lib/farm'
import { isRisky, tierInfo } from '../../lib/tiers'
import { ClusterGraph } from './ClusterGraph'
import { CountUp } from './CountUp'

export type Account = {
  id: string
  email: string
  tier: string
  score: number
  clusterId: string | null
  reasons: Array<{ code: string; points: number }>
  durationMs: number | null
  signals: Array<{ type: string; tier: string; matches: number[] }>
  credits: number
  granted: number
  grantStatus: string
}

type Visitor = { id: string; hash: string | null; browser: string; automated: boolean }

/** Plain names for the clues the engine stores. */
export const CLUE: Record<string, { name: string; code: string }> = {
  email_norm: { name: 'Inbox', code: 'EMAIL_NORM_MATCH' },
  phone: { name: 'Phone', code: 'PHONE_MATCH' },
  card_fingerprint: { name: 'Card', code: 'CARD_FINGERPRINT_MATCH' },
  oauth_sub: { name: 'Google login', code: 'OAUTH_SUB_MATCH' },
  fingerprint: { name: 'Device', code: 'FINGERPRINT_MATCH' },
  device_cookie: { name: 'Device cookie', code: 'DEVICE_COOKIE_MATCH' },
  ip: { name: 'Network', code: 'IP_MATCH' },
  ip_v6_64: { name: 'Home network', code: 'IP_V6_64_MATCH' },
  ua_hash: { name: 'Browser build', code: 'USER_AGENT_MATCH' },
}

const FIRST: Signup = { inbox: 'new', device: 'this', network: 'home', phone: 'same', card: 'same' }
const NEXT: Signup = { inbox: 'plus', device: 'this', network: 'home', phone: 'none', card: 'none' }

/** A farmer who gets more careful each time. The last one spends real money to get through. */
const SCRIPT: Array<{ s: Signup; say: string }> = [
  { s: FIRST, say: 'Maya signs up with her Gmail, verifies her phone and adds her card.' },
  {
    s: { inbox: 'plus', device: 'this', network: 'home', phone: 'none', card: 'none' },
    say: 'Account two: the same Gmail with a +tag, so it lands in the same inbox.',
  },
  {
    s: { inbox: 'new', device: 'fresh', network: 'vpn', phone: 'same', card: 'none' },
    say: 'Account three: new inbox, fresh browser, VPN. But the OTP goes to her own phone.',
  },
  {
    s: { inbox: 'new', device: 'fresh', network: 'vpn', phone: 'none', card: 'same' },
    say: 'Account four: new everything, until she adds her card for the trial.',
  },
  {
    s: { inbox: 'new', device: 'fresh', network: 'vpn', phone: 'new', card: 'new' },
    say: 'Account five: new inbox, browser, VPN, SIM and card. Nothing to link.',
  },
]

const ROWS: Array<{
  key: keyof Signup
  label: string
  icon: ReactNode
  first: string
  options: Array<{ v: string; label: string }>
}> = [
  {
    key: 'inbox',
    label: 'Inbox',
    icon: <Envelope size={15} />,
    first: 'Her own Gmail',
    options: [
      { v: 'plus', label: 'Gmail +tag' },
      { v: 'dots', label: 'Gmail dots' },
      { v: 'new', label: 'New inbox' },
    ],
  },
  {
    key: 'device',
    label: 'Browser',
    icon: <Desktop size={15} />,
    first: '',
    options: [
      { v: 'this', label: 'This one' },
      { v: 'fresh', label: 'Fresh profile' },
    ],
  },
  {
    key: 'network',
    label: 'Network',
    icon: <WifiHigh size={15} />,
    first: '',
    options: [
      { v: 'home', label: 'Home Wi-Fi' },
      { v: 'vpn', label: 'VPN' },
    ],
  },
  {
    key: 'phone',
    label: 'Phone OTP',
    icon: <DeviceMobile size={15} />,
    first: '',
    options: [
      { v: 'none', label: 'Skip' },
      { v: 'same', label: 'Her phone' },
      { v: 'new', label: 'New SIM' },
    ],
  },
  {
    key: 'card',
    label: 'Card',
    icon: <CreditCard size={15} />,
    first: '',
    options: [
      { v: 'none', label: 'Skip' },
      { v: 'same', label: 'Her card' },
      { v: 'new', label: 'New card' },
    ],
  },
]

const ENGINE_STEPS = [
  'Hashing the clues',
  'Looking for matches',
  'Scoring',
  'Applying the credit policy',
]

function browserName(ua: string): string {
  const m =
    ua.match(/Edg\/(\d+)/) ??
    ua.match(/Firefox\/(\d+)/) ??
    ua.match(/Chrome\/(\d+)/) ??
    ua.match(/Version\/(\d+).*Safari/)
  if (!m) return 'your browser'
  const name = ua.includes('Edg/')
    ? 'Edge'
    : ua.includes('Firefox/')
      ? 'Firefox'
      : ua.includes('Chrome/')
        ? 'Chrome'
        : 'Safari'
  return `${name} ${m[1]}`
}

/** The default free grant, used for accounts that were denied and never got one. */
const ASK = 1000

export type Outcome = 'kept' | 'held' | 'frozen' | 'denied'

/** Where an account's free credits ended up. */
export function outcomeOf(a: Account): Outcome {
  if (a.grantStatus === 'frozen' || a.grantStatus === 'clawed_back') return 'frozen'
  if (a.granted === 0) return 'denied'
  if (a.grantStatus === 'pending') return 'held'
  return 'kept'
}

export const OUTCOME_LABEL: Record<Outcome, string> = {
  kept: 'keeps credits',
  held: 'on hold',
  frozen: 'frozen',
  denied: 'denied',
}

const asked = (a: Account) => (a.granted > 0 ? a.granted : ASK)

export function FarmLab() {
  const [visitor, setVisitor] = useState<Visitor | null>(null)
  const [plan, setPlan] = useState<Signup[]>([])
  const [draft, setDraft] = useState<Signup>(FIRST)
  const [accounts, setAccounts] = useState<Account[]>([])
  const [busy, setBusy] = useState(false)
  const [stage, setStage] = useState(0)
  const [error, setError] = useState('')
  const [story, setStory] = useState('')
  const [playing, setPlaying] = useState(false)
  const [cost, setCost] = useState(4)
  const hash = useRef<string | null>(null)
  const stop = useRef(false)

  const run = useCallback(async (next: Signup[]) => {
    setBusy(true)
    setError('')
    setStage(0)
    const timer = setInterval(() => setStage((s) => Math.min(s + 1, ENGINE_STEPS.length - 1)), 260)
    try {
      const res = await fetch('/api/demo/farm', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ signups: next, fingerprintHash: hash.current }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? 'The demo engine failed. Try again.')
      setPlan(next)
      setAccounts(data.accounts)
      sessionStorage.setItem('tg-farm', JSON.stringify(next))
      return true
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The demo engine failed. Try again.')
      return false
    } finally {
      clearInterval(timer)
      setBusy(false)
    }
  }, [])

  useEffect(() => {
    ;(async () => {
      // The demo never verifies a challenge token, so skip requesting one.
      await init({ consent: true, challengeEndpoint: null }).catch(() => {})
      const fp = await getFingerprint().catch(() => null)
      hash.current = fp?.hash ?? null
      setVisitor({
        id: fp ? `fp_${fp.hash.slice(0, 12)}` : 'unavailable',
        hash: fp?.hash ?? null,
        browser: browserName(navigator.userAgent),
        automated: navigator.webdriver === true,
      })
      try {
        const saved = JSON.parse(sessionStorage.getItem('tg-farm') ?? '[]') as Signup[]
        if (Array.isArray(saved) && saved.length > 0 && saved.length <= MAX_SIGNUPS) {
          if (await run(saved)) setDraft(NEXT)
        }
      } catch {}
    })()
    return () => {
      stop.current = true
    }
  }, [run])

  const create = async () => {
    if (busy || plan.length >= MAX_SIGNUPS) return
    setStory('')
    if (await run([...plan, draft])) setDraft(NEXT)
  }

  const reset = () => {
    stop.current = true
    setPlaying(false)
    setPlan([])
    setAccounts([])
    setDraft(FIRST)
    setStory('')
    setError('')
    sessionStorage.removeItem('tg-farm')
  }

  const autoplay = async () => {
    reset()
    stop.current = false
    setPlaying(true)
    const done: Signup[] = []
    for (const step of SCRIPT) {
      if (stop.current) break
      setDraft(step.s)
      setStory(step.say)
      await new Promise((r) => setTimeout(r, 900))
      if (stop.current) break
      done.push(step.s)
      if (!(await run([...done]))) break
      await new Promise((r) => setTimeout(r, 2200))
    }
    if (!stop.current) {
      setStory(
        'The fifth account got through. It cost her a new SIM and a new card, so every extra free account now costs real money.',
      )
      setDraft(NEXT)
    }
    setPlaying(false)
  }

  const n = plan.length
  const full = n >= MAX_SIGNUPS
  const isFirst = n === 0
  const latest = accounts[accounts.length - 1]
  const granted = accounts.reduce((s, a) => s + asked(a), 0)
  const blocked = accounts.filter((a) => outcomeOf(a) !== 'kept').reduce((s, a) => s + asked(a), 0)
  const linkedCount = accounts.filter((a) => outcomeOf(a) !== 'kept').length

  return (
    <div className="panel">
      {/* Visitor bar */}
      <div
        className="flex flex-wrap items-center justify-between gap-3 px-4 sm:px-5 h-auto min-h-12 py-2.5 border-b"
        style={{ borderColor: 'var(--border)' }}
      >
        <p className="text-[14px]">
          You are Maya, on{' '}
          <span className="font-medium">{visitor ? visitor.browser : 'your browser'}</span>
          <span style={{ color: 'var(--muted)' }}> · device </span>
          <span className="font-mono text-[13px]" style={{ color: 'var(--accent-ink)' }}>
            {visitor ? visitor.id : 'reading…'}
          </span>
        </p>
        <span className="flex items-center gap-2 text-[12px]" style={{ color: 'var(--muted)' }}>
          <span className="live-dot" /> Real engine, fresh database, nothing stored
        </span>
      </div>

      <div className="grid lg:grid-cols-[340px_minmax(0,1fr)]">
        {/* Builder */}
        <div
          className="p-4 sm:p-5 border-b lg:border-b-0 lg:border-r"
          style={{ borderColor: 'var(--border)', background: 'var(--sunken)' }}
        >
          <div className="flex items-baseline justify-between">
            <p className="text-[15px] font-medium">
              {full ? 'Farm is full' : isFirst ? 'Her first account' : `Account ${n + 1}`}
            </p>
            <p className="font-mono text-[12px]" style={{ color: 'var(--muted)' }}>
              {n}/{MAX_SIGNUPS} made
            </p>
          </div>
          <p className="mt-1 text-[13px] lede" style={{ lineHeight: 1.55 }}>
            {isFirst
              ? 'Start honest. Then come back for more free credits and pick your tricks.'
              : 'Pick how you hide this one. Every choice becomes a real clue.'}
          </p>

          <div className="mt-4 space-y-3">
            {ROWS.map((row) => (
              <div key={row.key}>
                <p
                  className="flex items-center gap-1.5 text-[12px] font-medium mb-1.5"
                  style={{ color: 'var(--muted)' }}
                >
                  {row.icon}
                  {row.label}
                </p>
                {isFirst && row.key === 'inbox' ? (
                  <div className="seg w-full">
                    <button type="button" aria-pressed="true" className="flex-1">
                      {row.first}
                    </button>
                  </div>
                ) : (
                  <fieldset className="seg w-full m-0 min-w-0" aria-label={row.label}>
                    {row.options.map((o) => (
                      <button
                        key={o.v}
                        type="button"
                        aria-pressed={draft[row.key] === o.v}
                        disabled={busy || playing || full}
                        className="flex-1 justify-center disabled:cursor-default"
                        onClick={() => setDraft({ ...draft, [row.key]: o.v } as Signup)}
                      >
                        {o.label}
                      </button>
                    ))}
                  </fieldset>
                )}
              </div>
            ))}
          </div>

          <p
            className="mt-4 rounded-[9px] border px-3 py-2 font-mono text-[12px] truncate"
            style={{ borderColor: 'var(--border)', background: 'var(--surface)' }}
            title={emailFor(draft, n)}
          >
            {full ? 'No more sign-ups in this demo' : emailFor(draft, n)}
          </p>

          <button
            type="button"
            className="btn btn-primary w-full mt-3"
            disabled={busy || playing || full}
            onClick={create}
          >
            <Plus size={15} weight="bold" />
            {busy
              ? 'Signing up…'
              : isFirst
                ? 'Create her first account'
                : `Create account ${n + 1}`}
          </button>
          <div className="mt-2.5 grid grid-cols-2 gap-2">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={busy || playing}
              onClick={autoplay}
            >
              <Play size={13} weight="fill" /> Watch a farmer
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={busy || n === 0}
              onClick={reset}
            >
              <ArrowCounterClockwise size={13} weight="bold" /> Start over
            </button>
          </div>
        </div>

        {/* Results */}
        <div className="min-w-0">
          {/* Money */}
          <div
            className="grid grid-cols-2 md:grid-cols-4 border-b"
            style={{ borderColor: 'var(--border)' }}
          >
            <Stat label="Free accounts" value={<CountUp value={n} />} />
            <Stat
              label="Caught"
              value={<CountUp value={linkedCount} />}
              tone={linkedCount > 0 ? 'risk' : undefined}
            />
            <Stat
              label="Credits handed out"
              value={<CountUp value={granted - blocked} format />}
              sub={`of ${granted.toLocaleString('en-US')} asked for`}
            />
            <Stat
              label="You saved"
              value={
                <>
                  $<CountUp value={(blocked / 1000) * cost} format decimals={2} />
                </>
              }
              tone={blocked > 0 ? 'safe' : undefined}
              sub={
                <span className="inline-flex items-center gap-1">
                  at $
                  <input
                    aria-label="Your cost per 1,000 free credits, in dollars"
                    type="number"
                    min={0}
                    max={999}
                    step={0.5}
                    value={cost}
                    onChange={(e) => setCost(Math.max(0, Number(e.target.value) || 0))}
                    className="w-12 rounded-[5px] border px-1 font-mono text-[11.5px]"
                    style={{ borderColor: 'var(--border-strong)', background: 'var(--surface)' }}
                  />
                  per 1,000
                </span>
              }
            />
          </div>

          {story && (
            <div
              className="rise flex items-start gap-2.5 px-4 sm:px-5 py-3 border-b text-[13.5px]"
              style={{ borderColor: 'var(--border)', background: 'var(--accent-sky)' }}
            >
              <Play
                size={13}
                weight="fill"
                className="mt-[3px] shrink-0"
                style={{ color: 'var(--accent)' }}
              />
              <span>{story}</span>
            </div>
          )}

          <div className="grid xl:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
            {/* Graph */}
            <div
              className="p-4 sm:p-5 border-b xl:border-b-0 xl:border-r"
              style={{ borderColor: 'var(--border)' }}
            >
              <div className="flex items-center justify-between">
                <p className="cell-label">Who is behind these accounts</p>
                <span
                  className="flex items-center gap-3 text-[11px]"
                  style={{ color: 'var(--muted)' }}
                >
                  <span className="flex items-center gap-1.5">
                    <span
                      className="inline-block w-4 h-[2px]"
                      style={{ background: 'var(--accent)' }}
                    />
                    links
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span
                      className="inline-block w-4 border-t border-dashed"
                      style={{ borderColor: 'var(--faint)' }}
                    />
                    adds points
                  </span>
                </span>
              </div>
              <ClusterGraph accounts={accounts} busy={busy} />
            </div>

            {/* Engine trace */}
            <div className="p-4 sm:p-5">
              <p className="cell-label">
                {busy
                  ? 'Engine running'
                  : latest
                    ? `What the engine saw · account ${accounts.length}`
                    : 'Engine'}
              </p>
              {busy ? (
                <ul className="mt-3 space-y-2">
                  {ENGINE_STEPS.map((s, i) => (
                    <li
                      key={s}
                      className="flex items-center gap-2.5 text-[13.5px] transition-opacity"
                      style={{ opacity: i <= stage ? 1 : 0.35 }}
                    >
                      <span
                        className="inline-block size-1.5 rounded-full"
                        style={{
                          background:
                            i < stage
                              ? 'var(--safe)'
                              : i === stage
                                ? 'var(--accent)'
                                : 'var(--faint)',
                        }}
                      />
                      {s}
                      {i === stage && <span className="skeleton ml-auto" style={{ width: 48 }} />}
                    </li>
                  ))}
                </ul>
              ) : latest ? (
                <Trace account={latest} index={accounts.length - 1} accounts={accounts} />
              ) : (
                <p className="mt-3 text-[13.5px] lede">
                  Create an account and you&apos;ll see every clue the engine pulled from it, which
                  earlier account it matched, and what that did to the free credits.
                </p>
              )}
              {error && (
                <p className="mt-3 text-[13px] text-risk" role="alert">
                  {error}
                </p>
              )}
            </div>
          </div>

          {/* Ledger */}
          {accounts.length > 0 && (
            <div className="border-t" style={{ borderColor: 'var(--border)' }}>
              {accounts.map((a, i) => (
                <div
                  // biome-ignore lint/suspicious/noArrayIndexKey: each replay returns new ids
                  key={i}
                  className={`grid grid-cols-[28px_minmax(0,1fr)_auto] sm:grid-cols-[28px_minmax(0,1.4fr)_64px_110px_minmax(0,1fr)] items-center gap-x-3 gap-y-1 px-4 sm:px-5 py-2.5 ${i < accounts.length - 1 ? 'border-b' : ''} ${outcomeOf(a) !== 'kept' ? 'tint-risk' : ''}`}
                  style={{ borderColor: 'var(--border)' }}
                >
                  <span className="font-mono text-[12px]" style={{ color: 'var(--muted)' }}>
                    #{i + 1}
                  </span>
                  <span className="font-mono text-[12.5px] truncate">{a.email}</span>
                  <span
                    className={`font-mono text-[13px] sm:text-left text-right ${isRisky(a.tier) ? 'text-risk' : ''}`}
                  >
                    {a.score}
                  </span>
                  <span className="hidden sm:block">
                    <span
                      className={`chip ${isRisky(a.tier) ? 'chip-risk' : a.tier === 'allow' ? 'chip-safe' : ''}`}
                    >
                      {tierInfo(a.tier).label}
                    </span>
                  </span>
                  <span
                    className="col-span-2 col-start-2 sm:col-span-1 sm:col-start-auto text-[12.5px] font-mono"
                    style={{
                      color: outcomeOf(a) === 'kept' ? 'var(--safe)' : 'var(--accent-ink)',
                    }}
                  >
                    {outcomeOf(a) === 'kept' ? (
                      `${a.credits.toLocaleString('en-US')} credits`
                    ) : (
                      <>
                        <s>{asked(a).toLocaleString('en-US')}</s> {OUTCOME_LABEL[outcomeOf(a)]}
                      </>
                    )}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

function Stat({
  label,
  value,
  sub,
  tone,
}: {
  label: string
  value: ReactNode
  sub?: ReactNode
  tone?: 'risk' | 'safe'
}) {
  return (
    <div
      className="cell border-r last:border-r-0 [&:nth-child(2)]:border-r-0 md:[&:nth-child(2)]:border-r"
      style={{ borderColor: 'var(--border)' }}
    >
      <p className="cell-label">{label}</p>
      <p
        className="mt-1.5 font-pixel text-[28px] leading-none"
        style={{
          color:
            tone === 'risk' ? 'var(--accent-ink)' : tone === 'safe' ? 'var(--safe)' : 'var(--ink)',
        }}
      >
        {value}
      </p>
      {sub && (
        <p className="mt-1.5 text-[11.5px]" style={{ color: 'var(--muted)' }}>
          {sub}
        </p>
      )}
    </div>
  )
}

function Trace({
  account,
  index,
  accounts,
}: {
  account: Account
  index: number
  accounts: Account[]
}) {
  const keeper = accounts.findIndex((a) => a.clusterId != null && a.clusterId === account.clusterId)
  const points = new Map(account.reasons.map((r) => [r.code, r.points]))
  const rows = account.signals
    .filter((s) => CLUE[s.type])
    .map((s) => ({
      ...s,
      earlier: s.matches.filter((m) => m < index),
      pts: points.get(CLUE[s.type]?.code ?? '') ?? 0,
    }))
    .sort((a, b) => b.pts - a.pts || (a.tier === 'hard' ? -1 : 1))
  const outcome = outcomeOf(account)
  const out = outcome !== 'kept'
  const risky = isRisky(account.tier)
  const by = rows
    .filter((r) => r.tier === 'hard' && r.earlier.length > 0)
    .map((r) => CLUE[r.type]?.name.toLowerCase())
  const via = by.length > 0 ? ` by ${by.join(' and ')}` : ''
  const linkedTo = keeper >= 0 && keeper !== index ? `account #${keeper + 1}` : 'an earlier account'

  return (
    <div className="rise">
      <ul className="mt-3 divide-y" style={{ borderColor: 'var(--border)' }}>
        {rows.map((r) => (
          <li
            key={r.type}
            className="flex items-center gap-2 py-2 text-[13px]"
            style={{ borderColor: 'var(--border)' }}
          >
            <span className="w-[92px] shrink-0">{CLUE[r.type]?.name}</span>
            {r.earlier.length > 0 ? (
              <span className={`chip ${r.tier === 'hard' ? 'chip-risk' : ''}`}>
                matches #{r.earlier.map((m) => m + 1).join(', #')}
              </span>
            ) : (
              <span className="text-[12px]" style={{ color: 'var(--faint)' }}>
                new
              </span>
            )}
            <span
              className="ml-auto font-mono text-[12px]"
              style={{ color: r.pts > 0 ? 'var(--accent-ink)' : 'var(--faint)' }}
            >
              {r.pts > 0 ? `+${r.pts}` : r.tier === 'hard' ? 'strong' : 'weak'}
            </span>
          </li>
        ))}
      </ul>
      <div
        className="mt-3 rounded-[10px] border px-3.5 py-3"
        style={{
          borderColor: risky ? 'var(--accent-line)' : 'var(--border)',
          background: out ? 'var(--accent-bg)' : 'var(--safe-bg)',
        }}
      >
        <div className="flex items-center justify-between gap-3">
          <p className="text-[14px] font-medium">
            Score <CountUp value={account.score} />{' '}
            <span
              className={`chip ml-1 ${risky ? 'chip-risk' : account.tier === 'allow' ? 'chip-safe' : ''}`}
            >
              {tierInfo(account.tier).label}
            </span>
          </p>
          {account.durationMs != null && (
            <span className="font-mono text-[11.5px]" style={{ color: 'var(--muted)' }}>
              {account.durationMs} ms
            </span>
          )}
        </div>
        <p
          className="mt-1.5 text-[13px] leading-[1.55]"
          style={{ color: out ? 'var(--accent-ink)' : 'var(--safe)' }}
        >
          {outcome === 'frozen'
            ? `Linked to ${linkedTo}${via}. Its ${account.granted.toLocaleString('en-US')} free credits are frozen and go away in 48 hours unless it appeals.`
            : outcome === 'denied'
              ? `Linked to ${linkedTo}${via}. A score of ${account.score} is a deny, so it gets no free credits at all.`
              : outcome === 'held'
                ? `Linked to ${linkedTo}${via}. Its ${account.granted.toLocaleString('en-US')} credits wait until it passes a phone or card check.`
                : index === 0
                  ? `First account. It keeps all ${account.credits.toLocaleString('en-US')} free credits.`
                  : `No strong clue matched, so it keeps ${account.credits.toLocaleString('en-US')} credits. Weak clues only raise the score.`}
        </p>
      </div>
    </div>
  )
}
