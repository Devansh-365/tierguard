import { GeistMono } from 'geist/font/mono'
import { GeistPixelSquare } from 'geist/font/pixel'
import { GeistSans } from 'geist/font/sans'
import type { ReactNode } from 'react'
import { SiteHeader } from '../components/SiteHeader'
import { SupportPopup } from '../components/SupportPopup'
import './globals.css'

export const metadata = {
  title: 'tierguard: find the one person behind your free accounts',
  description:
    'Open-source TypeScript library that links free sign-ups sharing a card, Google login, phone or inbox, and freezes the free credits on the copies.',
}

const FOOTER = [
  {
    title: 'Product',
    links: [
      { href: '/demo', label: 'Live demo' },
      { href: '/#how', label: 'How it works' },
      { href: '/#agents', label: 'AI agents' },
    ],
  },
  {
    title: 'Docs',
    links: [
      { href: '/docs', label: 'Introduction' },
      { href: '/docs/mcp-setup', label: 'MCP server' },
      { href: '/docs/skills-install', label: 'Skills' },
    ],
  },
]

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html
      lang="en"
      className={`${GeistSans.variable} ${GeistMono.variable} ${GeistPixelSquare.variable} scroll-smooth`}
    >
      <body>
        <div className="shell">
          <SiteHeader />

          <main className="flex-1">{children}</main>

          <footer className="sect">
            <div className="pad pt-12 pb-6 grid gap-10 md:grid-cols-[minmax(0,1fr)_auto]">
              <div>
                <p className="text-[22px] font-medium leading-[1.3] tracking-[-0.03em]">
                  One person, one free tier.
                </p>
                <p className="mt-3 text-[14px]" style={{ color: 'var(--muted)' }}>
                  MIT licensed. Runs inside your app, on your own Postgres.
                </p>
              </div>
              <div className="grid grid-cols-2 gap-x-14 gap-y-2">
                {FOOTER.map((col) => (
                  <div key={col.title}>
                    <p className="text-[12.5px]" style={{ color: 'var(--muted)' }}>
                      {col.title}
                    </p>
                    <ul className="mt-3 space-y-2.5">
                      {col.links.map((l) => (
                        <li key={l.href}>
                          <a href={l.href} className="nav-link text-[14px]">
                            {l.label}
                          </a>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </div>

            {/* Big pixel wordmark, cut off at the bottom like a stamp. */}
            <div className="pad overflow-hidden select-none" aria-hidden="true">
              <p
                className="font-pixel leading-[0.8] tracking-[-0.02em] translate-y-[14%] text-center"
                style={{ fontSize: 'clamp(72px, 17vw, 220px)', color: 'var(--ink)' }}
              >
                tier<span style={{ color: 'var(--accent)' }}>guard</span>
              </p>
            </div>

            <div
              className="pad relative flex flex-wrap items-center justify-between gap-3 py-5 border-t"
              style={{ borderColor: 'var(--border)', background: 'var(--bg)' }}
            >
              <p className="text-[12px]" style={{ color: 'var(--muted)' }}>
                tierguard · MIT licensed
              </p>
              <p className="text-[12px]" style={{ color: 'var(--faint)' }}>
                The demo runs the real engine and stores nothing
              </p>
            </div>
          </footer>
        </div>
        <SupportPopup />
      </body>
    </html>
  )
}
