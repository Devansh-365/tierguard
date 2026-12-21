import { describe, expect, it } from 'vitest'
import { PACKAGE_NAME } from './index.js'

describe('adapter-razorpay', () => {
  it('exports its name', () => {
    expect(PACKAGE_NAME).toBe('@freemium-guard/adapter-razorpay')
  })
})
