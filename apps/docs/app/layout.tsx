import { RootProvider } from 'fumadocs-ui/provider/next'
import { GeistMono } from 'geist/font/mono'
import { GeistSans } from 'geist/font/sans'
import type { ReactNode } from 'react'
import 'fumadocs-ui/style.css'
import './global.css'

export const metadata = {
  title: { default: 'tierguard docs', template: '%s · tierguard docs' },
  description: 'Set up tierguard: stop one person farming your free tier with many accounts.',
}

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html
      lang="en"
      className={`${GeistSans.variable} ${GeistMono.variable}`}
      suppressHydrationWarning
    >
      <body>
        {/* The landing page is light only, so the docs are too. */}
        <RootProvider theme={{ enabled: false }} search={{ options: { api: '/docs/api/search' } }}>
          {children}
        </RootProvider>
      </body>
    </html>
  )
}
