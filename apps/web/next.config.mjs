// The docs are a separate Next.js app (apps/docs). This app serves them on the
// same domain by proxying /docs to it (Next.js multi-zones, see docs/adr/0003).
const DOCS_ORIGIN = process.env.DOCS_ORIGIN ?? 'https://tierguard-docs.vercel.app'

/** @type {import('next').NextConfig} */
const config = {
  reactStrictMode: true,
  devIndicators: false,
  serverExternalPackages: ['@electric-sql/pglite'],
  async rewrites() {
    // beforeFiles: run ahead of this app's own routing, so Next's segment
    // prefetch requests for /docs pages reach the docs app instead of a 404 here.
    return {
      beforeFiles: [
        { source: '/docs', destination: `${DOCS_ORIGIN}/docs` },
        { source: '/docs/:path+', destination: `${DOCS_ORIGIN}/docs/:path+` },
        { source: '/docs-static/:path+', destination: `${DOCS_ORIGIN}/docs-static/:path+` },
        { source: '/llms.txt', destination: `${DOCS_ORIGIN}/llms.txt` },
        { source: '/llms-full.txt', destination: `${DOCS_ORIGIN}/llms-full.txt` },
      ],
    }
  },
}

export default config
