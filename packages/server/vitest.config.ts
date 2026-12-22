import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    globals: true,
    // PGlite runs in-process; forks pool prevents WebAssembly sharing issues
    pool: 'forks',
  },
  resolve: {
    alias: {
      '@freemium-guard/shared/testing': new URL('../shared/src/testing.ts', import.meta.url)
        .pathname,
      '@freemium-guard/shared': new URL('../shared/src/index.ts', import.meta.url).pathname,
      '@freemium-guard/core': new URL('../core/src/index.ts', import.meta.url).pathname,
      '@freemium-guard/credit-policy': new URL('../credit-policy/src/index.ts', import.meta.url)
        .pathname,
      '@freemium-guard/db-postgres': new URL('../db-postgres/src/index.ts', import.meta.url)
        .pathname,
    },
  },
})
