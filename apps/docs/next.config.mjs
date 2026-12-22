import { createMDX } from 'fumadocs-mdx/next'

// The docs are served on the main site at /docs (apps/web proxies them, see
// docs/adr/0003). Assets get their own prefix so they never collide with the
// landing page's /_next files, and the bare docs domain sends people home.
const SITE_URL = process.env.SITE_URL ?? 'https://tierguard.vercel.app'

const withMDX = createMDX()

/** @type {import('next').NextConfig} */
const config = {
  reactStrictMode: true,
  devIndicators: false,
  assetPrefix: '/docs-static',
  env: { SITE_URL },
  async redirects() {
    return [{ source: '/', destination: SITE_URL, permanent: false }]
  },
}

export default withMDX(config)
