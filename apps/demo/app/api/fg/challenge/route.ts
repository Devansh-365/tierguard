import { auth, authReady } from '../../../../lib/auth'

/**
 * The browser SDK posts to /api/fg/challenge by default. Forward it to the
 * Better Auth plugin endpoint, which lives under /api/auth/fg/challenge.
 */
async function forward(request: Request): Promise<Response> {
  await authReady
  const url = new URL(request.url)
  url.pathname = '/api/auth/fg/challenge'
  return auth.handler(new Request(url, { method: request.method, headers: request.headers }))
}

export const GET = forward
export const POST = forward
