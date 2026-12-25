'use client'

import { ArrowRight, GithubLogo, List, Star, X } from '@phosphor-icons/react'
import { useEffect, useState } from 'react'
import { Mark } from './ui'

const LINKS = [
  { href: '/#how', id: 'how', label: 'How it works' },
  { href: '/#agents', id: 'agents', label: 'AI agents' },
  { href: '/#integrate', id: 'integrate', label: 'Integrate' },
  { href: '/docs', id: 'docs', label: 'Docs' },
]
const REPO = 'https://github.com/Devansh-365/tierguard'

/**
 * Sticky header. Transparent at the top of the page, a frosted bar once you scroll.
 * On the landing page the link for the section in view is lit up. Below md the links
 * move into a menu.
 */
export function SiteHeader() {
  const [scrolled, setScrolled] = useState(false)
  const [active, setActive] = useState<string | null>(null)
  const [open, setOpen] = useState(false)

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  // Light up the section that sits under the header.
  useEffect(() => {
    const sections = LINKS.map((l) => document.getElementById(l.id)).filter(
      (el): el is HTMLElement => el !== null,
    )
    if (sections.length === 0) return
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) setActive(e.target.id)
        }
      },
      { rootMargin: '-45% 0px -50% 0px' },
    )
    for (const s of sections) io.observe(s)
    const onTop = () => {
      if (window.scrollY < 200) setActive(null)
    }
    window.addEventListener('scroll', onTop, { passive: true })
    return () => {
      io.disconnect()
      window.removeEventListener('scroll', onTop)
    }
  }, [])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  return (
    <header className="site-head" data-scrolled={scrolled || open}>
      <nav className="pad flex h-[64px] items-center gap-4" aria-label="Main">
        <a href="/" className="site-brand" aria-label="tierguard home">
          <Mark size={24} />
          <span>tierguard</span>
        </a>

        <div className="nav-track hidden md:flex mx-auto">
          {LINKS.map((l) => (
            <a
              key={l.href}
              href={l.href}
              className="nav-item"
              aria-current={active === l.id ? 'true' : undefined}
            >
              {l.label}
            </a>
          ))}
        </div>

        <div className="ml-auto md:ml-0 flex items-center gap-2">
          <a
            href={REPO}
            target="_blank"
            rel="noreferrer"
            className="btn btn-secondary btn-sm hidden sm:inline-flex"
            aria-label="Star tierguard on GitHub"
          >
            <GithubLogo size={15} weight="fill" />
            Star
            <Star size={12} weight="fill" style={{ color: 'var(--accent)' }} />
          </a>
          <a href="/demo" className="btn btn-primary btn-sm hidden sm:inline-flex">
            Try the demo <ArrowRight size={13} weight="bold" />
          </a>
          <button
            type="button"
            className="icon-btn grid md:hidden"
            aria-label={open ? 'Close menu' : 'Open menu'}
            aria-expanded={open}
            aria-controls="mobile-menu"
            onClick={() => setOpen((o) => !o)}
          >
            {open ? <X size={17} weight="bold" /> : <List size={17} weight="bold" />}
          </button>
        </div>
      </nav>

      {open && (
        <div id="mobile-menu" className="mobile-menu md:hidden">
          <ul className="pad py-3">
            {LINKS.map((l) => (
              <li key={l.href}>
                <a href={l.href} className="mobile-link" onClick={() => setOpen(false)}>
                  {l.label}
                  <ArrowRight size={14} weight="bold" />
                </a>
              </li>
            ))}
          </ul>
          <div className="pad pb-5">
            <a href={REPO} target="_blank" rel="noreferrer" className="btn btn-secondary w-full">
              <GithubLogo size={15} weight="fill" />
              Star on GitHub
            </a>
          </div>
        </div>
      )}
    </header>
  )
}
