import type { BaseLayoutProps } from 'fumadocs-ui/layouts/shared'
import { HomeLink } from '../components/home-link'
import { NavActions } from '../components/site-nav'

// The landing page lives at the site root. In production the docs are served
// under it at /docs, on the same domain (see docs/adr/0003).
export const SITE_URL = process.env.SITE_URL ?? 'https://tierguard.vercel.app'

export const baseOptions: BaseLayoutProps = {
  nav: {
    title: HomeLink,
  },
  themeSwitch: { enabled: false },
  links: [{ type: 'custom', children: <NavActions /> }],
}
