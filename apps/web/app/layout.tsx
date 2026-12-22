import { ArrowUpRight } from '@phosphor-icons/react/dist/ssr'
import { GeistMono } from 'geist/font/mono'
import { GeistSans } from 'geist/font/sans'
import type { ReactNode } from 'react'
import { Mark } from '../components/ui'
import './globals.css'

export const metadata = {
  title: 'freemium-guard: find the one person behind your free accounts',
  description:
    'Open-source TypeScript library that links free sign-ups sharing a card, Google login, phone or inbox, and freezes the free credits on the copies.',
}

const DOCS = 'https://freemium-guard-docs.vercel.app'
const NAV = [
  { href: '#demo', label: 'Demo' },
  { href: '#how', label: 'How it works' },
  { href: '#integrate', label: 'Integrate' },
]

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${GeistSans.variable} ${GeistMono.variable} scroll-smooth`}>
      <body className="min-h-[100dvh] flex flex-col">
        <header
          className="sticky top-0 z-20 border-b"
          style={{
            borderColor: 'var(--border)',
            background: 'rgba(248,248,246,0.92)',
            backdropFilter: 'blur(10px)',
          }}
        >
          <nav className="mx-auto flex h-16 max-w-[1152px] items-center gap-6 px-5 sm:px-8">
            <a
              href="/"
              className="flex items-center gap-2.5 shrink-0"
              aria-label="freemium-guard home"
            >
              <Mark size={22} />
              <span className="font-mono text-[15px] font-medium tracking-tight">
                freemium-guard
              </span>
            </a>
            <div className="hidden md:flex flex-1 justify-center gap-8">
              {NAV.map((n) => (
                <a key={n.href} href={n.href} className="nav-link">
                  {n.label}
                </a>
              ))}
            </div>
            <a
              href={DOCS}
              target="_blank"
              rel="noreferrer"
              className="btn btn-primary btn-sm ml-auto md:ml-0"
            >
              Docs <ArrowUpRight size={13} weight="bold" />
            </a>
          </nav>
        </header>

        <main className="flex-1">{children}</main>

        <footer>
          <div className="frame flex flex-wrap items-center justify-between gap-3 px-5 sm:px-8 py-6">
            <p
              className="font-mono text-[11px] uppercase tracking-[0.06em]"
              style={{ color: 'var(--muted)' }}
            >
              freemium-guard · MIT licensed
            </p>
            <p
              className="font-mono text-[11px] uppercase tracking-[0.06em]"
              style={{ color: 'var(--faint)' }}
            >
              The demo runs the real engine and stores nothing
            </p>
          </div>
        </footer>
      </body>
    </html>
  )
}
