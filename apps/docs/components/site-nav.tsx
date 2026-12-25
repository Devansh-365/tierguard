// The right side of the docs header, built to match the landing page header
// (apps/web/components/SiteHeader.tsx). The landing page is another Next.js app,
// so every link here is a plain anchor (a full page load).

// SITE_URL is inlined at build time by next.config.mjs (env).
const SITE_URL = process.env.SITE_URL ?? 'https://tierguard.vercel.app'
const REPO = 'https://github.com/Devansh-365/tierguard'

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

function GithubMark() {
  return (
    <svg width="15" height="15" viewBox="0 0 256 256" fill="currentColor" aria-hidden="true">
      <path d="M216 104v8a56.06 56.06 0 0 1-48.44 55.47A39.8 39.8 0 0 1 176 192v40a8 8 0 0 1-8 8h-64a8 8 0 0 1-8-8v-16H72a40 40 0 0 1-40-40 24 24 0 0 0-24-24 8 8 0 0 1 0-16 40 40 0 0 1 40 40 24 24 0 0 0 24 24h24v-8a39.8 39.8 0 0 1 8.44-24.53A56.06 56.06 0 0 1 56 112v-8a58.14 58.14 0 0 1 7.69-28.32A59.78 59.78 0 0 1 69.07 28 8 8 0 0 1 76 24a59.75 59.75 0 0 1 48 24h24a59.75 59.75 0 0 1 48-24 8 8 0 0 1 6.93 4 59.74 59.74 0 0 1 5.37 47.68A58 58 0 0 1 216 104Z" />
    </svg>
  )
}

function StarMark() {
  return (
    <svg width="12" height="12" viewBox="0 0 256 256" fill="var(--accent)" aria-hidden="true">
      <path d="M234.29 114.85l-45 38.83L203 211.75a16.4 16.4 0 0 1-24.5 17.82L128 198.49l-50.53 31.08A16.4 16.4 0 0 1 53 211.75l13.76-58.07-45-38.83A16.46 16.46 0 0 1 31.08 86l59-4.76 22.76-55.08a16.36 16.36 0 0 1 30.27 0l22.75 55.08 59 4.76a16.46 16.46 0 0 1 9.37 28.86Z" />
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
        href={REPO}
        target="_blank"
        rel="noreferrer"
        className="tg-btn tg-btn-sm tg-star"
        aria-label="Star tierguard on GitHub"
      >
        <GithubMark />
        Star
        <StarMark />
      </a>
      <a href={`${SITE_URL}/demo`} className="tg-btn tg-btn-primary tg-btn-sm">
        Try the demo <Arrow />
      </a>
    </div>
  )
}
