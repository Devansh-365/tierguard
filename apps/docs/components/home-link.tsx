'use client'

import type { ComponentProps } from 'react'
import { Mark } from './mark'

// SITE_URL is inlined at build time by next.config.mjs (env).
const SITE_URL = process.env.SITE_URL ?? 'https://tierguard.vercel.app'

// The landing page is a different Next.js app, so this is a plain anchor
// (a full page load), never a client-side router link.
export function HomeLink({ href: _href, children: _children, ...props }: ComponentProps<'a'>) {
  return (
    <a {...props} href={SITE_URL} aria-label="tierguard home">
      <span className="tg-wordmark">
        <Mark size={20} />
        <span>tierguard</span>
      </span>
    </a>
  )
}
