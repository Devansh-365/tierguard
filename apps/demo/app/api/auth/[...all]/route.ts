import { toNextJsHandler } from 'better-auth/next-js'
import { auth, authReady } from '../../../../lib/auth'

const handlers = toNextJsHandler(auth)

export async function GET(request: Request): Promise<Response> {
  await authReady
  return handlers.GET(request)
}

export async function POST(request: Request): Promise<Response> {
  await authReady
  return handlers.POST(request)
}
