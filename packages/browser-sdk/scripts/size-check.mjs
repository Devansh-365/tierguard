/**
 * Measures the gzipped size of dist/index.js and enforces the 15 KB budget.
 * Run after build: `node scripts/size-check.mjs`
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
const limitKb = 15

console.log(`@freemium-guard/browser-sdk bundle size:`)
console.log(`  Raw:     ${rawKb} KB (${bytes.length} B)`)
console.log(`  Gzipped: ${gzKb} KB (${gzipped.length} B)`)
console.log(`  Budget:  ${limitKb} KB gzipped`)

if (gzipped.length > limitKb * 1024) {
  console.error(`\nFAIL: ${gzKb} KB exceeds the ${limitKb} KB gzipped budget.`)
  process.exit(1)
} else {
  console.log(`\nPASS: ${gzKb} KB <= ${limitKb} KB`)
}
