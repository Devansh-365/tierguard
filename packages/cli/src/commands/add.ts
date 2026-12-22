/**
 * fg add <component> - copy a registry component into your project.
 *
 * Uses a shadcn-style pattern: copies a .tsx file from packages/cli/registry/
 * into the user's project. Refuses to overwrite without --force.
 */
import { access, copyFile, mkdir, readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import type { OutputContext } from '../output.js'
import { fail, header, info, ok } from '../output.js'

export interface AddOptions {
  component: string
  force?: boolean
  outDir?: string // override destination directory
  json?: boolean
  cwd?: string
}

interface ManifestEntry {
  name: string
  file: string
  description: string
  destination: string
}

interface Manifest {
  components: ManifestEntry[]
}

function findRegistryDir(): string {
  // When running from dist/index.js, registry is at ../registry/ (sibling of dist/)
  // When running from src (via tsx/vitest), registry is at ../../registry/
  const thisFile = fileURLToPath(import.meta.url)
  const thisDir = path.dirname(thisFile)

  // Try dist sibling first
  const fromDist = path.resolve(thisDir, '..', 'registry')
  // Try src sibling (for tests)
  const fromSrc = path.resolve(thisDir, '..', '..', 'registry')

  // Return the one that is likely to exist - we check both but prefer the dist path.
  // The caller will verify existence via readFile.
  return fromDist.includes('/dist/') ? fromDist : fromSrc
}

async function loadManifest(): Promise<Manifest> {
  const registryDir = findRegistryDir()
  const manifestPath = path.join(registryDir, 'manifest.json')
  try {
    const raw = await readFile(manifestPath, 'utf8')
    return JSON.parse(raw) as Manifest
  } catch {
    // Fallback: try resolved path via require
    try {
      const req = createRequire(import.meta.url)
      const pkg = req.resolve('@freemium-guard/cli/package.json')
      const pkgDir = path.dirname(pkg)
      const raw = await readFile(path.join(pkgDir, 'registry', 'manifest.json'), 'utf8')
      return JSON.parse(raw) as Manifest
    } catch {
      throw new Error(
        'Could not locate registry/manifest.json. Make sure @freemium-guard/cli is installed correctly.',
      )
    }
  }
}

async function fileExists(p: string): Promise<boolean> {
  try {
    await access(p)
    return true
  } catch {
    return false
  }
}

export async function runAdd(opts: AddOptions): Promise<{ written: string }> {
  const ctx: OutputContext = { json: opts.json ?? false, yes: false }
  const cwd = opts.cwd ?? process.cwd()

  if (!opts.json) header(ctx, `fg add ${opts.component}`)

  let manifest: Manifest
  try {
    manifest = await loadManifest()
  } catch (err) {
    fail(ctx, err instanceof Error ? err.message : String(err))
    process.exitCode = 1
    return { written: '' }
  }

  const entry = manifest.components.find(
    (c) => c.name === opts.component || c.name === opts.component.toLowerCase(),
  )

  if (!entry) {
    const names = manifest.components.map((c) => c.name).join(', ')
    fail(ctx, `Unknown component "${opts.component}". Available: ${names}`)
    process.exitCode = 1
    return { written: '' }
  }

  const registryDir = findRegistryDir()
  const srcPath = path.join(registryDir, entry.file)

  // Destination: use --out-dir if provided, otherwise use the manifest's destination
  const destRelative = opts.outDir
    ? path.join(opts.outDir, path.basename(entry.file))
    : entry.destination
  const destPath = path.isAbsolute(destRelative) ? destRelative : path.join(cwd, destRelative)

  // Check source exists
  if (!(await fileExists(srcPath))) {
    fail(ctx, `Registry file not found: ${srcPath}. This component may not be implemented yet.`)
    process.exitCode = 1
    return { written: '' }
  }

  // Check destination doesn't already exist (unless --force)
  if (!opts.force && (await fileExists(destPath))) {
    fail(ctx, `${destRelative} already exists. Use --force to overwrite.`)
    process.exitCode = 1
    return { written: '' }
  }

  // Create destination directory and copy
  await mkdir(path.dirname(destPath), { recursive: true })
  await copyFile(srcPath, destPath)

  if (opts.json) {
    // Single JSON output - no intermediate ok()/info() calls in JSON mode
    console.log(
      JSON.stringify({ ok: true, data: { component: entry.name, written: destRelative } }),
    )
  } else {
    ok(ctx, `Copied ${entry.name} to ${destRelative}`)
    info(ctx, entry.description)
  }

  return { written: destPath }
}
