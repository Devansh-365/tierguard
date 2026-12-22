/**
 * fg init - scaffold freemium-guard into an existing project.
 *
 * Steps with DATABASE_URL set:   3 (write config, add plugin, start app)
 * Steps from scratch:            5-6 (set DATABASE_URL, write config, migrate, add plugin, add client, start)
 */
import { randomBytes } from 'node:crypto'
import { access, appendFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { authLabel, type DetectedAuth, detectAuth } from '../detect/auth.js'
import { type DetectedFramework, detectFramework, frameworkLabel } from '../detect/framework.js'
import { type DetectedOrm, detectOrm, ormLabel } from '../detect/orm.js'
import type { OutputContext } from '../output.js'
import { fail, header, info, ok, step } from '../output.js'
import { runDoctor } from './doctor.js'

export interface InitOptions {
  framework?: string
  auth?: string
  yes: boolean
  json: boolean
  databaseUrl?: string
  cwd?: string
}

export interface InitResult {
  framework: DetectedFramework
  auth: DetectedAuth
  orm: DetectedOrm
  filesWritten: string[]
  fromScratch: boolean
  secretGenerated: boolean
}

function configTemplate(mode: 'shadow' | 'enforce' = 'shadow'): string {
  return `import { defineConfig } from '@freemium-guard/shared'

export default defineConfig({
  hmacSecret: process.env.FG_HMAC_SECRET!,
  databaseUrl: process.env.DATABASE_URL,
  mode: '${mode}',
})
`
}

function betterAuthPluginTemplate(): string {
  return `import { freemiumGuard } from '@freemium-guard/adapter-better-auth'
import fgConfig from '../freemium-guard.config.js'

// Add this plugin to your Better Auth server config:
//
//   export const auth = betterAuth({
//     plugins: [freemiumGuardPlugin],
//   })
//
export const freemiumGuardPlugin = freemiumGuard(fgConfig)
`
}

function challengeRouteTemplate(): string {
  return `import { issueChallengeHandler } from '@freemium-guard/adapter-better-auth/server'
import fgConfig from '../../../../freemium-guard.config.js'

export const { GET, POST } = issueChallengeHandler(fgConfig)
`
}

function proofPageTemplate(framework: DetectedFramework): string {
  if (framework === 'next-app-router') {
    return `import { FgStatusPanel } from '@freemium-guard/adapter-better-auth/react'

/**
 * Freemium Guard proof page - shows the current guard status for the signed-in user.
 * Remove or protect this route before going to production.
 */
export default function FgCheckPage() {
  return (
    <main style={{ padding: '2rem', fontFamily: 'sans-serif' }}>
      <h1>Freemium Guard - Status Check</h1>
      <FgStatusPanel />
    </main>
  )
}
`
  }
  return `<!-- Freemium Guard status page placeholder - replace with your framework's component -->
<h1>Freemium Guard Status</h1>
`
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath)
    return true
  } catch {
    return false
  }
}

async function safeWriteFile(filePath: string, content: string, force: boolean): Promise<boolean> {
  if (!force && (await fileExists(filePath))) return false
  await mkdir(path.dirname(filePath), { recursive: true })
  await writeFile(filePath, content, 'utf8')
  return true
}

async function appendEnvLocal(envPath: string, key: string, value: string): Promise<void> {
  let existing = ''
  try {
    existing = await readFile(envPath, 'utf8')
  } catch {
    // file doesn't exist yet
  }
  if (existing.includes(`${key}=`)) return
  const prefix = existing && !existing.endsWith('\n') ? '\n' : ''
  await appendFile(envPath, `${prefix}${key}=${value}\n`, 'utf8')
}

export async function runInit(opts: InitOptions): Promise<InitResult> {
  const ctx: OutputContext = { json: opts.json, yes: opts.yes }
  const cwd = opts.cwd ?? process.cwd()

  header(ctx, 'freemium-guard init')

  // Detection
  const framework =
    (opts.framework as DetectedFramework | undefined) ?? (await detectFramework(cwd))
  const auth = (opts.auth as DetectedAuth | undefined) ?? (await detectAuth(cwd))
  const orm = await detectOrm(cwd)

  info(ctx, `Framework: ${frameworkLabel(framework)}`)
  info(ctx, `Auth:      ${authLabel(auth)}`)
  info(ctx, `ORM:       ${ormLabel(orm)}`)

  const hasDatabaseUrl = !!(opts.databaseUrl ?? process.env['DATABASE_URL'])
  const fromScratch = !hasDatabaseUrl

  const totalSteps = fromScratch ? 6 : 3
  let currentStep = 0

  const filesWritten: string[] = []

  // Step: generate HMAC secret
  currentStep++
  step(ctx, currentStep, totalSteps, 'Generating HMAC secret')

  const secret = randomBytes(32).toString('hex')
  const envPath = path.join(cwd, '.env.local')
  await appendEnvLocal(envPath, 'FG_HMAC_SECRET', secret)
  const secretGenerated = true

  // Do NOT print the secret to stdout ever
  ok(ctx, 'FG_HMAC_SECRET written to .env.local')

  // Step: write config file
  currentStep++
  step(ctx, currentStep, totalSteps, 'Writing freemium-guard.config.ts')

  const configPath = path.join(cwd, 'freemium-guard.config.ts')
  const wrote = await safeWriteFile(configPath, configTemplate('shadow'), false)
  if (wrote) {
    filesWritten.push('freemium-guard.config.ts')
    ok(ctx, 'freemium-guard.config.ts created (mode: shadow)')
  } else {
    info(ctx, 'freemium-guard.config.ts already exists, skipping')
  }

  // Step: framework/auth wiring
  if (framework === 'next-app-router' && auth === 'better-auth') {
    currentStep++
    step(ctx, currentStep, totalSteps, 'Adding Better Auth plugin wiring')

    const pluginPath = path.join(cwd, 'lib', 'freemium-guard-plugin.ts')
    const pluginWrote = await safeWriteFile(pluginPath, betterAuthPluginTemplate(), false)
    if (pluginWrote) {
      filesWritten.push('lib/freemium-guard-plugin.ts')
      ok(ctx, 'lib/freemium-guard-plugin.ts created')
    }

    const challengePath = path.join(cwd, 'app', 'api', 'fg', 'challenge', 'route.ts')
    const challengeWrote = await safeWriteFile(challengePath, challengeRouteTemplate(), false)
    if (challengeWrote) {
      filesWritten.push('app/api/fg/challenge/route.ts')
      ok(ctx, 'app/api/fg/challenge/route.ts created')
    }

    const proofPath = path.join(cwd, 'app', 'fg-check', 'page.tsx')
    const proofWrote = await safeWriteFile(proofPath, proofPageTemplate(framework), false)
    if (proofWrote) {
      filesWritten.push('app/fg-check/page.tsx')
      ok(ctx, 'app/fg-check/page.tsx created')
    }
  } else if (framework === 'next-app-router') {
    // Generic Next.js proof page without auth wiring
    const proofPath = path.join(cwd, 'app', 'fg-check', 'page.tsx')
    const proofWrote = await safeWriteFile(proofPath, proofPageTemplate(framework), false)
    if (proofWrote) {
      filesWritten.push('app/fg-check/page.tsx')
      ok(ctx, 'app/fg-check/page.tsx created')
    }
  }

  if (opts.json) {
    console.log(
      JSON.stringify({
        ok: true,
        data: {
          framework,
          auth,
          orm,
          filesWritten,
          fromScratch,
          secretGenerated,
          nextSteps: fromScratch
            ? [
                'Set DATABASE_URL in .env.local',
                'Run: npx freemium-guard migrate',
                'Add the plugin to your auth config',
                'Add the browser client to your app',
                'Start your app',
              ]
            : ['Add the plugin to your auth config', 'Start your app'],
        },
      }),
    )
  } else {
    console.log('\nNext steps:')
    if (fromScratch) {
      console.log('  1. Add DATABASE_URL to .env.local')
      console.log('  2. Run: npx freemium-guard migrate')
      console.log('  3. Add freemiumGuardPlugin to your auth config')
      console.log('  4. Add the browser client to your app layout')
      console.log('  5. Start your app')
    } else {
      console.log('  1. Add freemiumGuardPlugin to your auth config')
      console.log('  2. Start your app')
    }

    if (framework === 'next-app-router') {
      console.log('\nProof page available at: /fg-check (remove in production)')
    }
  }

  // Run doctor at the end if DATABASE_URL is available
  if (hasDatabaseUrl) {
    try {
      await runDoctor({
        pglite: false,
        databaseUrl: opts.databaseUrl,
        json: opts.json,
        cwd,
      })
    } catch (err) {
      fail(ctx, `Doctor check failed: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  return { framework, auth, orm, filesWritten, fromScratch, secretGenerated }
}
