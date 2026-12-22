import { DocsLayout } from 'fumadocs-ui/layouts/notebook'
import type { ReactNode } from 'react'
import { NavTrack } from '../../components/site-nav'
import { source } from '../../lib/source'
import { baseOptions } from '../layout.config'

// The notebook layout gives a full-width top header, so the docs can carry the same
// header as the landing page: wordmark, the link track, X and "Try the demo".
export default function Layout({ children }: { children: ReactNode }) {
  return (
    <DocsLayout
      tree={source.pageTree}
      {...baseOptions}
      nav={{ ...baseOptions.nav, mode: 'top', children: <NavTrack /> }}
      sidebar={{ collapsible: false }}
    >
      {children}
    </DocsLayout>
  )
}
