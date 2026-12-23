import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    globals: true,
    // PGlite runs in-process; forks pool prevents WebAssembly sharing issues
    pool: 'forks',
    // Each test boots its own PGlite (WebAssembly Postgres). Under a full parallel run of
    // every package that can take longer than the 5s default.
    testTimeout: 30_000,
  },
  resolve: {
    alias: {
      '@tierguard/shared/testing': new URL('../shared/src/testing.ts', import.meta.url).pathname,
      '@tierguard/shared': new URL('../shared/src/index.ts', import.meta.url).pathname,
      '@tierguard/core': new URL('../core/src/index.ts', import.meta.url).pathname,
      '@tierguard/credit-policy': new URL('../credit-policy/src/index.ts', import.meta.url)
        .pathname,
      '@tierguard/db-postgres': new URL('../db-postgres/src/index.ts', import.meta.url).pathname,
    },
  },
})
