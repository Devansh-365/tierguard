import { describe, expect, it } from 'vitest'
import { PACKAGE_NAME } from './index.js'

describe('mcp', () => {
  it('exports its name', () => {
    expect(PACKAGE_NAME).toBe('@freemium-guard/mcp')
  })
})
