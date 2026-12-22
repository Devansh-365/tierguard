import type { ReactNode } from 'react'
import { isRisky, TIERS } from '../lib/tiers'

/** Full-width band with a dashed bottom rule, holding the dashed content frame. */
export function Band({
  children,
  className = '',
  inner = '',
  cross = true,
}: {
  children: ReactNode
  className?: string
  inner?: string
  cross?: boolean
}) {
  return (
    <section className={`band ${className}`}>
      <div className={`frame ${cross ? 'cross' : ''} ${inner}`}>{children}</div>
    </section>
  )
}

export function Cell({
  label,
  children,
  className = '',
  mono = false,
}: {
  label: string
  children: ReactNode
  className?: string
  mono?: boolean
}) {
  return (
    <div className={`cell ${className}`}>
      <p className="cell-label">{label}</p>
      <div className={`cell-value ${mono ? 'font-mono text-[13px]' : ''}`}>{children}</div>
    </div>
  )
}

/** Semicircle gauge with tick marks at the tier boundaries. Server safe. */
export function Gauge({
  score,
  tier,
  size = 220,
}: {
  score: number | null
  tier?: string
  size?: number
}) {
  const r = 80
  const cx = 100
  const cy = 100
  const pct = score == null ? 0 : Math.min(100, Math.max(0, score)) / 100
  const point = (p: number, radius: number) => {
    const a = Math.PI * (1 - p)
    return [
      Math.round((cx + radius * Math.cos(a)) * 100) / 100,
      Math.round((cy - radius * Math.sin(a)) * 100) / 100,
    ] as const
  }
  const [ex, ey] = point(pct, r)
  const large = pct > 0.5 ? 1 : 0
  const risky = tier ? isRisky(tier) : false
  const stroke = risky ? 'var(--accent)' : tier === 'allow' ? 'var(--safe)' : 'var(--ink)'
  const ticks = Array.from({ length: 41 }, (_, i) => i / 40)
  const bounds = TIERS.slice(1).map((t) => t.min / 100)

  return (
    <svg
      viewBox="0 0 200 118"
      width={size}
      height={(size * 118) / 200}
      role="img"
      aria-label={score == null ? 'Not scored yet' : `Risk score ${score} out of 100`}
    >
      {ticks.map((t) => {
        const major = bounds.some((b) => Math.abs(b - t) < 0.001)
        const [x1, y1] = point(t, major ? 90 : 92)
        const [x2, y2] = point(t, 97)
        const lit = score != null && t <= pct
        return (
          <line
            key={t}
            x1={x1}
            y1={y1}
            x2={x2}
            y2={y2}
            stroke={lit ? stroke : major ? 'var(--faint)' : 'var(--border-strong)'}
            strokeWidth={major ? 1.4 : 1}
            strokeLinecap="round"
          />
        )
      })}
      <path
        d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`}
        fill="none"
        stroke="var(--border)"
        strokeWidth="7"
        strokeLinecap="butt"
      />
      {score != null && score > 0 && (
        <path
          d={`M ${cx - r} ${cy} A ${r} ${r} 0 ${large} 1 ${ex} ${ey}`}
          fill="none"
          stroke={stroke}
          strokeWidth="7"
          strokeLinecap="butt"
        />
      )}
      <text
        x={cx}
        y={cy - 8}
        textAnchor="middle"
        className="font-mono"
        style={{ fontSize: 40, fontWeight: 500, letterSpacing: '-0.04em' }}
        fill={score == null ? 'var(--faint)' : risky ? 'var(--accent-ink)' : 'var(--ink)'}
      >
        {score == null ? '--' : score}
      </text>
      <text
        x={cx}
        y={cy + 14}
        textAnchor="middle"
        className="font-mono"
        style={{ fontSize: 8.5, letterSpacing: '0.12em' }}
        fill="var(--muted)"
      >
        RISK SCORE
      </text>
    </svg>
  )
}

/** Horizontal score track with tier bands labelled underneath. */
export function ScoreTrack({ score, tier }: { score: number; tier: string }) {
  const pct = Math.min(100, Math.max(0, score))
  const risky = isRisky(tier)
  return (
    <div>
      <div className="relative h-2 rounded-full" style={{ background: 'var(--sunken)' }}>
        <div
          className="absolute inset-y-0 left-0 rounded-full"
          style={{
            width: `${Math.max(pct, 1.5)}%`,
            background: risky ? 'var(--accent)' : 'var(--ink)',
          }}
        />
        {TIERS.slice(1).map((t) => (
          <div
            key={t.tier}
            className="absolute -top-1 -bottom-1 w-px"
            style={{ left: `${t.min}%`, background: 'var(--border-strong)' }}
          />
        ))}
      </div>
      <div className="relative mt-2 h-4">
        {TIERS.map((t) => {
          const active = t.tier === tier
          return (
            <span
              key={t.tier}
              className="absolute font-mono text-[10.5px] whitespace-nowrap"
              style={{
                left: `${t.min}%`,
                color: active ? (risky ? 'var(--accent-ink)' : 'var(--ink)') : 'var(--faint)',
                fontWeight: active ? 600 : 400,
                transform: t.tier === 'deny' ? 'translateX(-30%)' : undefined,
              }}
            >
              {t.label}
            </span>
          )
        })}
      </div>
    </div>
  )
}

export function Mark({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <rect x="1" y="1" width="18" height="18" rx="4" fill="var(--ink)" />
      <circle cx="7" cy="8" r="2" fill="var(--bg)" />
      <circle cx="13" cy="8" r="2" fill="var(--accent)" />
      <circle cx="10" cy="13.5" r="2" fill="var(--accent)" />
      <path d="M13 8L10 13.5" stroke="var(--accent)" strokeWidth="1.2" />
    </svg>
  )
}
