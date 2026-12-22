import { readFile } from 'node:fs/promises'
import path from 'node:path'

export type DetectedOrm = 'drizzle' | 'prisma' | 'kysely' | 'typeorm' | 'none' | 'unknown'

export async function detectOrm(cwd: string): Promise<DetectedOrm> {
  try {
    const raw = await readFile(path.join(cwd, 'package.json'), 'utf8')
    const pkg = JSON.parse(raw) as Record<string, unknown>
    const deps = {
      ...((pkg['dependencies'] as Record<string, string> | undefined) ?? {}),
      ...((pkg['devDependencies'] as Record<string, string> | undefined) ?? {}),
    }

    if ('drizzle-orm' in deps) return 'drizzle'
    if ('prisma' in deps || '@prisma/client' in deps) return 'prisma'
    if ('kysely' in deps) return 'kysely'
    if ('typeorm' in deps) return 'typeorm'
    return 'none'
  } catch {
    return 'unknown'
  }
}

export function ormLabel(orm: DetectedOrm): string {
  switch (orm) {
    case 'drizzle':
      return 'Drizzle ORM'
    case 'prisma':
      return 'Prisma'
    case 'kysely':
      return 'Kysely'
    case 'typeorm':
      return 'TypeORM'
    case 'none':
      return 'None (raw SQL)'
    default:
      return 'Unknown'
  }
}
