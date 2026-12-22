'use client'

import { isRisky } from '../../lib/tiers'
import { type Account, CLUE, OUTCOME_LABEL, outcomeOf } from './FarmLab'

const W = 400
const H = 300
// Six seats in a ring. Account 1 sits on the left.
const SEATS: Array<[number, number]> = [
  [62, 150],
  [136, 52],
  [264, 52],
  [338, 150],
  [264, 248],
  [136, 248],
]

type Edge = { a: number; b: number; hard: string[]; soft: string[] }

function edgesOf(accounts: Account[]): Edge[] {
  const map = new Map<string, Edge>()
  accounts.forEach((acc, i) => {
    for (const s of acc.signals) {
      const name = CLUE[s.type]?.name
      if (!name) continue
      for (const j of s.matches) {
        if (j <= i || j >= accounts.length) continue
        const key = `${i}-${j}`
        const e = map.get(key) ?? { a: i, b: j, hard: [], soft: [] }
        const list = s.tier === 'hard' ? e.hard : e.soft
        if (!list.includes(name)) list.push(name)
        map.set(key, e)
      }
    }
  })
  return [...map.values()]
}

/** Live picture of the farm: one node per account, a line for every clue two accounts share. */
export function ClusterGraph({ accounts, busy }: { accounts: Account[]; busy: boolean }) {
  const edges = edgesOf(accounts)
  const pending = busy ? accounts.length : -1

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="mt-2 w-full h-auto"
      role="img"
      aria-label={`${accounts.length} accounts. ${edges.filter((e) => e.hard.length).length} strong links between them.`}
    >
      <defs>
        <pattern id="cg-dots" width="12" height="12" patternUnits="userSpaceOnUse">
          <circle cx="6" cy="6" r="0.9" fill="#e2e2df" />
        </pattern>
      </defs>
      <rect width={W} height={H} rx="12" fill="url(#cg-dots)" />

      {accounts.length === 0 && !busy && (
        <text x={W / 2} y={H / 2} textAnchor="middle" style={{ fontSize: 13 }} fill="var(--muted)">
          No accounts yet. Create the first one on the left.
        </text>
      )}

      {edges.map((e) => {
        const [x1, y1] = SEATS[e.a] as [number, number]
        const [x2, y2] = SEATS[e.b] as [number, number]
        const hard = e.hard.length > 0
        const label = hard
          ? e.hard.join(' + ')
          : e.soft.length > 2
            ? `${e.soft.length} weak clues`
            : e.soft.join(' + ')
        const mx = (x1 + x2) / 2
        const my = (y1 + y2) / 2
        const w = label.length * 6.7 + 16
        return (
          <g key={`${e.a}-${e.b}`} className="cg-edge">
            <line
              x1={x1}
              y1={y1}
              x2={x2}
              y2={y2}
              stroke={hard ? 'var(--accent)' : 'var(--faint)'}
              strokeWidth={hard ? 2 : 1.2}
              strokeDasharray={hard ? undefined : '3 4'}
              pathLength={1}
              className={hard ? 'cg-draw' : undefined}
            />
            <g transform={`translate(${mx - w / 2} ${my - 9})`}>
              <rect
                width={w}
                height="19"
                rx="9.5"
                fill={hard ? 'var(--accent)' : '#fff'}
                stroke={hard ? 'none' : 'var(--border-strong)'}
              />
              <text
                x={w / 2}
                y="13.2"
                textAnchor="middle"
                className="font-mono"
                style={{ fontSize: 11 }}
                fill={hard ? '#fff' : 'var(--muted)'}
              >
                {label}
              </text>
            </g>
          </g>
        )
      })}

      {accounts.map((a, i) => {
        const [x, y] = SEATS[i] as [number, number]
        const outcome = outcomeOf(a)
        const out = outcome !== 'kept'
        const ring = out ? 'var(--accent)' : 'var(--safe)'
        return (
          // Keyed by seat: every request replays the farm and returns new ids.
          // biome-ignore lint/suspicious/noArrayIndexKey: seat order is the identity
          <g key={i} transform={`translate(${x} ${y})`}>
            <g className="cg-node">
              {out && <circle r="32" fill="var(--accent-bg)" className="cg-pulse" />}
              <circle r="24" fill="#fff" stroke={ring} strokeWidth="2" />
              <text
                textAnchor="middle"
                y="5"
                className="font-pixel"
                style={{ fontSize: 17 }}
                fill={isRisky(a.tier) ? 'var(--accent-ink)' : 'var(--ink)'}
              >
                {a.score}
              </text>
              <text
                textAnchor="middle"
                y={y < 100 ? -33 : 41}
                className="font-mono"
                style={{ fontSize: 11 }}
                fill="var(--muted)"
              >
                #{i + 1} {OUTCOME_LABEL[outcome]}
              </text>
            </g>
          </g>
        )
      })}

      {pending >= 0 && pending < SEATS.length && (
        <g transform={`translate(${SEATS[pending]?.[0]} ${SEATS[pending]?.[1]})`}>
          <circle
            r="22"
            fill="#fff"
            stroke="var(--border-strong)"
            strokeDasharray="3 3"
            className="cg-spin"
          />
          <text
            textAnchor="middle"
            y="4"
            className="font-mono"
            style={{ fontSize: 10 }}
            fill="var(--muted)"
          >
            #{pending + 1}
          </text>
        </g>
      )}
    </svg>
  )
}
