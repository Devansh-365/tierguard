/**
 * Measures the gzipped size of dist/index.js (wrapper only, botd is external).
 * Run after build: `node scripts/size-check.mjs`
 *
 * Size notes:
 *   - This wrapper is built with `--external @fingerprintjs/botd`, so the
 *     measurement reflects only the plugin shim code.
 *   - @fingerprintjs/botd itself is approximately 15 KB gzipped when bundled.
 *     If you bundle botd into your app alongside this plugin the combined
 *     size is roughly 15-16 KB gzipped, exceeding the 8 KB advisory target.
 *   - Recommendation: keep botd as an external/peer dependency and load it
 *     lazily. The 8 KB target is not met when botd is fully bundled.
 */

import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'

const __dirname = dirname(fileURLToPath(import.meta.url))
const bundlePath = resolve(__dirname, '../dist/index.js')

let bytes
try {
  bytes = readFileSync(bundlePath)
} catch {
  console.error('dist/index.js not found. Run `pnpm build` first.')
  process.exit(1)
}

const gzipped = gzipSync(bytes)
const rawKb = (bytes.length / 1024).toFixed(2)
const gzKb = (gzipped.length / 1024).toFixed(2)

console.log(`@freemium-guard/browser-sdk-botd bundle size (wrapper only, botd is external):`)
console.log(`  Raw:     ${rawKb} KB (${bytes.length} B)`)
console.log(`  Gzipped: ${gzKb} KB (${gzipped.length} B)`)
console.log()
console.log(`Advisory targets:`)
console.log(`  Wrapper alone:  < 1 KB gzipped  (this file)`)
console.log(`  Wrapper + botd: ~15-16 KB gzipped (when bundled together)`)
console.log()
console.log(`The plan's 8 KB advisory target cannot be met when @fingerprintjs/botd`)
console.log(`is bundled inline. Keep botd as a lazily-loaded external dependency.`)
console.log(`Recommendation in docs: declare @fingerprintjs/botd as a peerDependency`)
console.log(`and let your bundler (Vite, Next.js, Webpack) handle code-splitting.`)
