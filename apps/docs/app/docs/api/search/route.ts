import { createFromSource } from 'fumadocs-core/search/server'
import { source } from '../../../../lib/source'

// Lives under /docs so it is reachable through the main site's /docs proxy.
export const { GET } = createFromSource(source)
