import { readFile } from 'node:fs/promises'
import path from 'node:path'

export type DetectedAuth = 'better-auth' | 'next-auth' | 'supabase' | 'clerk' | 'none' | 'unknown'

export async function detectAuth(cwd: string): Promise<DetectedAuth> {
  try {
    const raw = await readFile(path.join(cwd, 'package.json'), 'utf8')
    const pkg = JSON.parse(raw) as Record<string, unknown>
    const deps = {
      ...((pkg['dependencies'] as Record<string, string> | undefined) ?? {}),
      ...((pkg['devDependencies'] as Record<string, string> | undefined) ?? {}),
    }

    if ('better-auth' in deps) return 'better-auth'
    if ('next-auth' in deps) return 'next-auth'
    if ('@supabase/supabase-js' in deps || '@supabase/auth-helpers-nextjs' in deps)
      return 'supabase'
    if ('@clerk/nextjs' in deps || '@clerk/clerk-sdk-node' in deps) return 'clerk'
    return 'none'
  } catch {
    return 'unknown'
  }
}

export function authLabel(auth: DetectedAuth): string {
  switch (auth) {
    case 'better-auth':
      return 'Better Auth'
    case 'next-auth':
      return 'Auth.js (NextAuth v5)'
    case 'supabase':
      return 'Supabase Auth'
    case 'clerk':
      return 'Clerk'
    case 'none':
      return 'None detected'
    default:
      return 'Unknown'
  }
}
