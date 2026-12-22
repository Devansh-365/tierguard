import { Hono } from 'hono'
import { describe, expect, it, vi } from 'vitest'
import { internalError } from './error.js'

describe('internalError', () => {
  it('returns a generic message and never the underlying error text', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const app = new Hono()
    app.get('/boom', (c) =>
      internalError(
        c,
        new Error('duplicate key value violates unique constraint "fg_grants_pkey"'),
      ),
    )
    const res = await app.request('/boom')
    expect(res.status).toBe(500)
    const text = await res.text()
    expect(text).not.toContain('fg_grants')
    expect(text).toContain('An unexpected error occurred')
    expect(spy).toHaveBeenCalled()
    spy.mockRestore()
  })
})
