import type { BaseLayoutProps } from 'fumadocs-ui/layouts/shared'
import { HomeLink } from '../components/home-link'

// The landing page lives at the site root. In production the docs are served
// under it at /docs, on the same domain (see docs/adr/0003).
export const SITE_URL = process.env.SITE_URL ?? 'https://tierguard.vercel.app'

export const baseOptions: BaseLayoutProps = {
  nav: {
    title: HomeLink,
  },
  themeSwitch: { enabled: false },
  links: [
    {
      type: 'custom',
      children: (
        <a className="tg-navlink" href={`${SITE_URL}/#demo`}>
          Live demo
        </a>
      ),
    },
    {
      text: 'GitHub',
      url: 'https://github.com/Devansh-365/tierguard',
      external: true,
    },
  ],
}
