import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    globals: true,
    // Integration tests can be slow (PGlite init, 100-way concurrency)
    testTimeout: 30_000,
  },
})
