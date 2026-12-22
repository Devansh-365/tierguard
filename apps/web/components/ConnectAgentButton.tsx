import type { CSSProperties } from 'react'

// Center tile sits on top; tiles further out sit behind it.
const FAN = [
  { logo: 'cursor.svg', label: 'Cursor' },
  { logo: 'codex.svg', label: 'Codex' },
  { logo: 'claudecode.svg', label: 'Claude Code' },
  { logo: 'geminicli.svg', label: 'Gemini CLI' },
  { logo: 'windsurf.svg', label: 'Windsurf' },
]

function tileStyle(i: number): CSSProperties {
  const o = i - (FAN.length - 1) / 2 // -2..2
  const a = Math.abs(o)
  return {
    // Rest: tucked behind the button's top edge in a shallow arc.
    '--x0': `${o * 26}px`,
    '--y0': `${a * 3 - 4}px`,
    '--r0': `${o * 6}deg`,
    // Hover: rise and spread.
    '--x1': `${o * 40}px`,
    '--y1': `${-18 + a * 4}px`,
    '--r1': `${o * 10}deg`,
    // The center tile leads, outer pairs follow.
    '--d': `${a * 25}ms`,
    zIndex: 10 - a,
  } as CSSProperties
}

/** Jumps to the agent setup. Agent logos peek over the button and fan out on hover or focus. */
export function ConnectAgentButton({
  href = '#agents',
  label = 'Set up with your agent',
}: {
  href?: string
  label?: string
}) {
  return (
    <div className="agent-fan">
      <div aria-hidden="true" className="agent-fan__tiles">
        {FAN.map((t, i) => (
          <span key={t.logo} title={t.label} style={tileStyle(i)} className="agent-fan__tile">
            {/* biome-ignore lint/performance/noImgElement: tiny static logos */}
            <img
              className="agent-fan__logo"
              src={`/logos/${t.logo}`}
              alt=""
              width={18}
              height={18}
            />
          </span>
        ))}
      </div>
      <a href={href} className="btn btn-secondary agent-fan__btn">
        <span className="font-mono text-[13px]" style={{ color: 'var(--muted)' }}>
          &gt;_
        </span>
        {label}
      </a>
    </div>
  )
}
