import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    globals: true,
  },
  resolve: {
    alias: {
      // Resolve @tierguard/shared/testing from source so the conformance
      // suite uses the same vitest instance as this test runner.
      // The dist/testing.js bundles vitest internals, causing two separate
      // vitest contexts when imported from another package.
      '@tierguard/shared/testing': new URL('../../packages/shared/src/testing.ts', import.meta.url)
        .pathname,
      '@tierguard/shared': new URL('../../packages/shared/src/index.ts', import.meta.url).pathname,
    },
  },
})
