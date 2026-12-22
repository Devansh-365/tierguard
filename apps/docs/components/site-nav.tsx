// The right side of the docs header, built to match the landing page header
// (apps/web/components/SiteHeader.tsx). The landing page is another Next.js app,
// so every link here is a plain anchor (a full page load).

// SITE_URL is inlined at build time by next.config.mjs (env).
const SITE_URL = process.env.SITE_URL ?? 'https://tierguard.vercel.app'
const X_PROFILE = 'https://x.com/devansh_0718'

const LINKS = [
  { href: `${SITE_URL}/#how`, label: 'How it works' },
  { href: `${SITE_URL}/#agents`, label: 'AI agents' },
  { href: `${SITE_URL}/#integrate`, label: 'Integrate' },
  { href: '/docs', label: 'Docs', current: true },
]

function Arrow() {
  return (
    <svg width="13" height="13" viewBox="0 0 256 256" fill="currentColor" aria-hidden="true">
      <path d="M224.49 136.49l-72 72a12 12 0 0 1-17-17L187 140H40a12 12 0 0 1 0-24h147l-51.49-51.51a12 12 0 0 1 17-17l72 72a12 12 0 0 1-.02 17z" />
    </svg>
  )
}

function XMark() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M18.9 1.15h3.68l-8.04 9.19L24 22.85h-7.41l-5.8-7.58-6.64 7.58H.47l8.6-9.83L0 1.15h7.59l5.24 6.93 6.07-6.93Zm-1.29 19.5h2.04L6.48 3.24H4.3l13.31 17.41Z" />
    </svg>
  )
}

export function NavTrack() {
  return (
    <div className="tg-track">
      {LINKS.map((l) => (
        <a
          key={l.label}
          href={l.href}
          className="tg-track-item"
          aria-current={l.current ? 'page' : undefined}
        >
          {l.label}
        </a>
      ))}
    </div>
  )
}

export function NavActions() {
  return (
    <div className="flex items-center gap-2">
      <a
        href={X_PROFILE}
        target="_blank"
        rel="noreferrer"
        className="tg-icon-btn"
        aria-label="tierguard on X"
      >
        <XMark />
      </a>
      <a href={`${SITE_URL}/demo`} className="tg-btn tg-btn-primary tg-btn-sm">
        Try the demo <Arrow />
      </a>
    </div>
  )
}
