/**
 * Hero illustration: one person drawn in halftone dots, five free accounts around them.
 * The first account keeps its credits. The other four link back through a shared clue
 * and get theirs frozen. Static SVG, animated with CSS only. Server safe.
 */

const W = 480
const H = 470
const CX = 240
const CY = 228

// 13 x 15 bust. '#' is a dot.
const BUST = [
  '....#####....',
  '...#######...',
  '..#########..',
  '..#########..',
  '..#########..',
  '..#########..',
  '...#######...',
  '....#####....',
  '.............',
  '...#######...',
  '.###########.',
  '#############',
  '#############',
  '#############',
  '#############',
]
const STEP = 8.4

type Card = {
  x: number
  y: number
  email: string
  clue: string | null
}

const CARD_W = 184
const CARD_H = 52

const CARDS: Card[] = [
  { x: 10, y: 44, email: 'maya.r@gmail.com', clue: null },
  { x: 288, y: 24, email: 'm.aya.r+2@gmail.com', clue: 'same inbox' },
  { x: 292, y: 206, email: 'mayar.work@proton.me', clue: 'same card' },
  { x: 250, y: 396, email: 'maya.free3@outlook.com', clue: 'same phone' },
  { x: 6, y: 352, email: 'mr.trial.acct@gmail.com', clue: 'same card' },
]

function round(n: number) {
  return Math.round(n * 10) / 10
}

export function HeroArt() {
  const bustW = (BUST[0]?.length ?? 0) * STEP
  const bustH = BUST.length * STEP
  const ox = CX - bustW / 2 + STEP / 2
  const oy = CY - bustH / 2 + STEP / 2 - 6

  const dots: Array<{ x: number; y: number; r: number }> = []
  BUST.forEach((row, j) => {
    for (let i = 0; i < row.length; i++) {
      if (row[i] !== '#') continue
      // Lit from the top left: dots shrink toward the bottom right.
      const shade = (i / 12) * 0.6 + (j / 14) * 0.4
      dots.push({ x: round(ox + i * STEP), y: round(oy + j * STEP), r: round(3.5 - shade * 1.6) })
    }
  })

  const links = CARDS.map((c) => {
    const ax = c.x + CARD_W / 2
    const ay = c.y + CARD_H / 2
    const dx = CX - ax
    const dy = CY - ay
    const len = Math.hypot(dx, dy)
    const stop = 76
    const ex = CX - (dx / len) * stop
    const ey = CY - (dy / len) * stop
    return {
      ax,
      ay,
      ex: round(ex),
      ey: round(ey),
      mx: round((ax + ex) / 2),
      my: round((ay + ey) / 2),
    }
  })

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="w-full h-auto"
      role="img"
      aria-label="Five free accounts linked back to one person. The first keeps its credits, the other four are frozen."
    >
      <defs>
        <pattern id="ht-dots" width="7" height="7" patternUnits="userSpaceOnUse">
          <circle cx="3.5" cy="3.5" r="1.15" fill="#d8d8d5" />
        </pattern>
        <radialGradient id="ht-fade">
          <stop offset="0.35" stopColor="#fff" stopOpacity="0" />
          <stop offset="1" stopColor="#fff" stopOpacity="1" />
        </radialGradient>
        <mask id="ht-mask">
          <circle cx={CX} cy={CY} r="196" fill="url(#ht-fade)" />
        </mask>
        <filter id="card-shadow" x="-20%" y="-30%" width="140%" height="170%">
          <feDropShadow dx="0" dy="2" stdDeviation="2" floodColor="#1d1d1c" floodOpacity="0.07" />
          <feDropShadow dx="0" dy="8" stdDeviation="8" floodColor="#1d1d1c" floodOpacity="0.06" />
        </filter>
      </defs>

      {/* Halftone disc behind the person */}
      <circle cx={CX} cy={CY} r="196" fill="#fafaf9" />
      <circle cx={CX} cy={CY} r="196" fill="url(#ht-dots)" mask="url(#ht-mask)" />
      <circle cx={CX} cy={CY} r="196" fill="none" stroke="var(--border)" />

      {/* Links from each account to the person */}
      {links.map((l, i) => {
        const copy = CARDS[i]?.clue != null
        return (
          <line
            key={CARDS[i]?.email}
            className="art-link"
            style={{ ['--i' as string]: i }}
            x1={l.ax}
            y1={l.ay}
            x2={l.ex}
            y2={l.ey}
            stroke={copy ? 'var(--accent)' : 'var(--faint)'}
            strokeWidth="1.3"
            strokeDasharray={copy ? '4 4' : '2 4'}
            strokeLinecap="round"
          />
        )
      })}

      {/* The person */}
      <g>
        {dots.map((d) => (
          <circle key={`${d.x}-${d.y}`} cx={d.x} cy={d.y} r={d.r} fill="var(--ink)" />
        ))}
      </g>
      <text
        x={CX}
        y={CY + 86}
        textAnchor="middle"
        className="font-mono"
        style={{ fontSize: 11, letterSpacing: '0.02em' }}
        fill="var(--muted)"
      >
        1 person · 5 accounts
      </text>

      {/* Clue labels on the links */}
      {links.map((l, i) => {
        const clue = CARDS[i]?.clue
        if (!clue) return null
        const w = clue.length * 6.6 + 16
        return (
          <g
            key={`flag-${CARDS[i]?.email}`}
            transform={`translate(${round(l.mx - w / 2)} ${round(l.my - 10)})`}
          >
            <g className="art-flag" style={{ ['--i' as string]: i }}>
              <rect width={w} height="20" rx="10" fill="var(--accent)" />
              <text
                x={w / 2}
                y="13.8"
                textAnchor="middle"
                className="font-mono"
                style={{ fontSize: 10.5, fontWeight: 500 }}
                fill="#fff"
              >
                {clue}
              </text>
            </g>
          </g>
        )
      })}

      {/* Account cards */}
      {CARDS.map((c, i) => {
        const copy = c.clue != null
        return (
          <g key={c.email} transform={`translate(${c.x} ${c.y})`}>
            <g className="art-card" style={{ ['--i' as string]: i }}>
              <rect
                width={CARD_W}
                height={CARD_H}
                rx="11"
                fill="#fff"
                stroke={copy ? 'var(--accent-line)' : 'var(--border-strong)'}
                filter="url(#card-shadow)"
              />
              <text
                x="14"
                y="21"
                className="font-mono"
                style={{ fontSize: 11.5 }}
                fill="var(--ink)"
              >
                {c.email}
              </text>
              <circle cx="17.5" cy="35.5" r="3" fill={copy ? 'var(--accent)' : 'var(--safe)'} />
              <text
                x="26"
                y="39.5"
                style={{ fontSize: 11 }}
                fill={copy ? 'var(--accent-ink)' : 'var(--safe)'}
              >
                {copy ? 'Frozen · 1,000 credits' : 'First account · keeps 1,000'}
              </text>
            </g>
          </g>
        )
      })}
    </svg>
  )
}
