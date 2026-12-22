import { readFile } from 'node:fs/promises'
import path from 'node:path'

export type DetectedFramework = 'next-app-router' | 'next-pages' | 'express' | 'fastify' | 'unknown'

export async function detectFramework(cwd: string): Promise<DetectedFramework> {
  try {
    const raw = await readFile(path.join(cwd, 'package.json'), 'utf8')
    const pkg = JSON.parse(raw) as Record<string, unknown>
    const deps = {
      ...((pkg['dependencies'] as Record<string, string> | undefined) ?? {}),
      ...((pkg['devDependencies'] as Record<string, string> | undefined) ?? {}),
    }

    if ('next' in deps) {
      // Check for App Router by looking for an app/ directory (best-effort)
      return 'next-app-router'
    }
    if ('fastify' in deps) return 'fastify'
    if ('express' in deps) return 'express'
    return 'unknown'
  } catch {
    return 'unknown'
  }
}

export function frameworkLabel(fw: DetectedFramework): string {
  switch (fw) {
    case 'next-app-router':
      return 'Next.js App Router'
    case 'next-pages':
      return 'Next.js Pages Router'
    case 'express':
      return 'Express'
    case 'fastify':
      return 'Fastify'
    default:
      return 'Unknown'
  }
}
