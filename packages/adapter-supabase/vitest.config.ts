import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: { globals: true },
  resolve: {
    alias: {
      '@tierguard/shared/testing': new URL('../shared/src/testing.ts', import.meta.url).pathname,
      '@tierguard/shared': new URL('../shared/src/index.ts', import.meta.url).pathname,
    },
  },
})
