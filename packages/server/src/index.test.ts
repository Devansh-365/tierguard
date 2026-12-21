import { describe, expect, it } from 'vitest'
import { PACKAGE_NAME } from './index.js'

describe('server', () => {
  it('exports its name', () => {
    expect(PACKAGE_NAME).toBe('@freemium-guard/server')
  })
})
