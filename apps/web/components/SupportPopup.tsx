'use client'

import { GithubLogo, Star, X, XLogo } from '@phosphor-icons/react'
import { useEffect, useRef, useState } from 'react'
import { Mark } from './ui'

const REPO = 'https://github.com/Devansh-365/tierguard'
// The repo is private until launch. Flip this when it goes public to show the Star button.
const REPO_PUBLIC = false
const X_PROFILE = 'https://x.com/devansh_0718'
const KEY = 'tg-support-dismissed'

/**
 * Small card that slides in from the bottom right while the visitor scrolls down past the
 * first screen. Scrolling back up hides it again. Closing it is remembered on this device.
 */
export function SupportPopup() {
  const [dismissed, setDismissed] = useState(true)
  const [shown, setShown] = useState(false)
  const [mounted, setMounted] = useState(false)
  const ready = useRef(false)

  useEffect(() => {
    try {
      if (localStorage.getItem(KEY)) return
    } catch {}
    setDismissed(false)
    let lastY = window.scrollY
    const onScroll = () => {
      const y = window.scrollY
      const delta = y - lastY
      // Ignore tiny jitters, like momentum scrolling settling.
      if (Math.abs(delta) < 6) return
      lastY = y
      const past = y > window.innerHeight * 0.8
      if (delta > 0 && past) {
        if (ready.current) {
          setShown(true)
        } else {
          // Mount hidden first, then show on the next frame so it slides in.
          ready.current = true
          setMounted(true)
          requestAnimationFrame(() => requestAnimationFrame(() => setShown(true)))
        }
      } else if (delta < 0 || !past) {
        setShown(false)
      }
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  const close = () => {
    setShown(false)
    setDismissed(true)
    try {
      localStorage.setItem(KEY, '1')
    } catch {}
  }

  if (dismissed || !mounted) return null

  return (
    <aside
      className="support-pop"
      data-shown={shown}
      aria-label="Support tierguard"
      aria-hidden={!shown}
      inert={!shown}
    >
      <button type="button" className="support-pop__close" onClick={close} aria-label="Close">
        <X size={16} weight="bold" />
      </button>
      <Mark size={34} />
      <p className="mt-3.5 text-[17px] font-semibold tracking-[-0.02em]">Like tierguard?</p>
      <p className="mt-1 text-[14px] leading-[1.5]" style={{ color: 'var(--text)' }}>
        It&apos;s free and open source. Follow along for what ships next.
      </p>
      <div className={`mt-4 grid gap-2 ${REPO_PUBLIC ? 'grid-cols-2' : 'grid-cols-1'}`}>
        {REPO_PUBLIC && (
          <a href={REPO} target="_blank" rel="noreferrer" className="btn btn-secondary btn-sm">
            <GithubLogo size={15} weight="fill" />
            Star
            <Star size={12} weight="fill" style={{ color: 'var(--accent)' }} />
          </a>
        )}
        <a href={X_PROFILE} target="_blank" rel="noreferrer" className="btn btn-secondary btn-sm">
          <XLogo size={14} weight="bold" />
          Follow
        </a>
      </div>
    </aside>
  )
}
