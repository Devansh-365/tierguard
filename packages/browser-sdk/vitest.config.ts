import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    globals: true,
    environment: 'happy-dom',
    // e2e/ runs in real Chrome via `pnpm test:e2e`, not in vitest
    exclude: ['e2e/**', 'node_modules/**', 'dist/**'],
  },
})
