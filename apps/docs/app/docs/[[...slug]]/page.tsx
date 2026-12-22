import { DocsBody, DocsDescription, DocsPage, DocsTitle } from 'fumadocs-ui/layouts/notebook/page'
import { notFound } from 'next/navigation'
import { source } from '../../../lib/source'
import { getMDXComponents } from '../../../mdx-components'

type PageProps = { params: Promise<{ slug?: string[] }> }

// The small label above each page title, named after the sidebar group.
const SECTION: Record<string, string> = {
  quickstart: 'Quickstart',
  concepts: 'Reference',
  'guard-ai-routes': 'Reference',
  'cli-reference': 'Reference',
  'mcp-setup': 'Reference',
  'skills-install': 'Reference',
  privacy: 'Operations',
  'self-hosting': 'Operations',
  faq: 'Operations',
}

function sectionFor(slug?: string[]) {
  const first = slug?.[0]
  if (!first) return 'Get started'
  return SECTION[first] ?? 'Docs'
}

export default async function Page({ params }: PageProps) {
  const { slug } = await params
  const page = source.getPage(slug)
  if (!page) notFound()

  // toc is loaded lazily in the async entry API
  const loaded = await page.data.load()
  const MDX = page.data.body
  // frontmatter fields are directly on page.data
  const fm = page.data as unknown as { title?: string; description?: string }

  return (
    <DocsPage toc={loaded.toc} full={false}>
      <p className="tg-kicker">{sectionFor(slug)}</p>
      <DocsTitle>{fm.title}</DocsTitle>
      <DocsDescription>{fm.description}</DocsDescription>
      <DocsBody>
        {/* biome-ignore lint/suspicious/noExplicitAny: MDXComponents type from mdx/types not installed */}
        <MDX components={getMDXComponents() as any} />
      </DocsBody>
    </DocsPage>
  )
}

export async function generateStaticParams() {
  return source.generateParams()
}

export async function generateMetadata({ params }: PageProps) {
  const { slug } = await params
  const page = source.getPage(slug)
  if (!page) notFound()

  const fm = page.data as unknown as { title?: string; description?: string }

  return {
    title: fm.title,
    description: fm.description,
  }
}
