import { readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { runAdd } from './commands/add.js'

describe('fg add', () => {
  let tmpDir: string

  beforeEach(async () => {
    const { mkdir } = await import('node:fs/promises')
    tmpDir = path.join(tmpdir(), `fg-test-add-${Date.now()}-${Math.random().toString(36).slice(2)}`)
    await mkdir(tmpDir, { recursive: true })
  })

  afterEach(async () => {
    await rm(tmpDir, { recursive: true, force: true })
  })

  it('copies review-queue component into the target directory', async () => {
    const result = await runAdd({
      component: 'review-queue',
      outDir: tmpDir,
      json: false,
      cwd: tmpDir,
    })

    expect(result.written).toBeTruthy()
    // Verify the file was actually written
    const content = await readFile(result.written, 'utf8')
    expect(content).toContain('ReviewQueue')
    expect(content).toContain('function')
  })

  it('refuses to overwrite an existing file without --force', async () => {
    // First copy
    await runAdd({ component: 'review-queue', outDir: tmpDir, json: false, cwd: tmpDir })

    // Second copy without --force should fail
    const originalExitCode = process.exitCode
    process.exitCode = undefined

    const output: string[] = []
    const originalErr = console.error
    console.error = (...args: unknown[]) => output.push(args.join(' '))

    try {
      await runAdd({ component: 'review-queue', outDir: tmpDir, json: false, cwd: tmpDir })
    } finally {
      console.error = originalErr
    }

    expect(process.exitCode).toBe(1)
    process.exitCode = originalExitCode as number | undefined
  })

  it('--force overwrites an existing file', async () => {
    // First copy
    await runAdd({ component: 'review-queue', outDir: tmpDir, json: false, cwd: tmpDir })
    // Second copy with --force
    const result = await runAdd({
      component: 'review-queue',
      outDir: tmpDir,
      force: true,
      json: false,
      cwd: tmpDir,
    })
    expect(result.written).toBeTruthy()
  })

  it('errors on unknown component', async () => {
    const originalExitCode = process.exitCode
    process.exitCode = undefined

    try {
      await runAdd({ component: 'nonexistent-widget', outDir: tmpDir, json: false, cwd: tmpDir })
      expect(process.exitCode).toBe(1)
    } finally {
      process.exitCode = originalExitCode as number | undefined
    }
  })

  it('--json outputs valid JSON on success', async () => {
    const output: string[] = []
    const original = console.log
    console.log = (...args: unknown[]) => output.push(args.join(' '))

    try {
      await runAdd({ component: 'review-queue', outDir: tmpDir, json: true, cwd: tmpDir })
    } finally {
      console.log = original
    }

    const jsonLines = output.filter((l) => l.trim().startsWith('{'))
    expect(jsonLines.length).toBeGreaterThan(0)

    const parsed = JSON.parse(jsonLines[0] ?? '{}') as { ok: boolean; data?: { component: string } }
    expect(parsed.ok).toBe(true)
    expect(parsed.data?.component).toBe('review-queue')
  })
})
