import { readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { runInit } from './commands/init.js'

const TMP_BASE = tmpdir()

async function makeTmpProject(overrides: Record<string, unknown> = {}): Promise<string> {
  const dir = path.join(
    TMP_BASE,
    `tg-test-init-${Date.now()}-${Math.random().toString(36).slice(2)}`,
  )
  const { mkdir, writeFile } = await import('node:fs/promises')
  await mkdir(dir, { recursive: true })
  const pkg = {
    name: 'my-test-app',
    version: '0.1.0',
    dependencies: {
      next: '^15.0.0',
      'better-auth': '^1.0.0',
    },
    ...overrides,
  }
  await writeFile(path.join(dir, 'package.json'), JSON.stringify(pkg, null, 2))
  return dir
}

describe('tg init', () => {
  let tmpDir: string

  beforeEach(async () => {
    tmpDir = await makeTmpProject()
  })

  afterEach(async () => {
    await rm(tmpDir, { recursive: true, force: true })
  })

  it('detects Next.js + Better Auth and writes config file', async () => {
    const result = await runInit({
      yes: true,
      json: false,
      cwd: tmpDir,
    })

    expect(result.framework).toBe('next-app-router')
    expect(result.auth).toBe('better-auth')
    expect(result.filesWritten).toContain('tierguard.config.ts')
  })

  it('defaults to shadow mode', async () => {
    await runInit({ yes: true, json: false, cwd: tmpDir })

    const config = await readFile(path.join(tmpDir, 'tierguard.config.ts'), 'utf8')
    expect(config).toContain("mode: 'shadow'")
  })

  it('writes TIERGUARD_HMAC_SECRET to .env.local but does NOT print it to stdout', async () => {
    const output: string[] = []
    const originalLog = console.log
    console.log = (...args: unknown[]) => output.push(args.join(' '))

    try {
      await runInit({ yes: true, json: false, cwd: tmpDir })
    } finally {
      console.log = originalLog
    }

    // Secret must be in .env.local
    const envLocal = await readFile(path.join(tmpDir, '.env.local'), 'utf8')
    expect(envLocal).toMatch(/TIERGUARD_HMAC_SECRET=[0-9a-f]{64}/)

    // Secret value must NOT appear in any output line
    const secretMatch = /TIERGUARD_HMAC_SECRET=([0-9a-f]+)/.exec(envLocal)
    const secretValue = secretMatch?.[1]
    expect(secretValue).toBeDefined()
    if (secretValue) {
      for (const line of output) {
        expect(line).not.toContain(secretValue)
      }
    }
  })

  it('--json mode outputs valid JSON', async () => {
    const output: string[] = []
    const originalLog = console.log
    console.log = (...args: unknown[]) => output.push(args.join(' '))

    try {
      await runInit({ yes: true, json: true, cwd: tmpDir })
    } finally {
      console.log = originalLog
    }

    const jsonLines = output.filter((l) => l.trim().startsWith('{'))
    expect(jsonLines.length).toBeGreaterThan(0)

    for (const line of jsonLines) {
      const parsed = JSON.parse(line) as { ok: boolean; data?: unknown }
      expect(typeof parsed.ok).toBe('boolean')
    }
  })

  it('writes Next.js App Router challenge route and proof page', async () => {
    const result = await runInit({ yes: true, json: false, cwd: tmpDir })

    expect(result.filesWritten).toContain('app/api/tg/challenge/route.ts')
    expect(result.filesWritten).toContain('app/tg-check/page.tsx')
  })

  it('reports fromScratch=true when DATABASE_URL is absent', async () => {
    // Ensure no DATABASE_URL in env for this test
    const saved = process.env['DATABASE_URL']
    delete process.env['DATABASE_URL']

    try {
      const result = await runInit({ yes: true, json: false, cwd: tmpDir })
      expect(result.fromScratch).toBe(true)
    } finally {
      if (saved !== undefined) process.env['DATABASE_URL'] = saved
    }
  })
})
