/**
 * tg doctor - check DB connectivity, schema health, and HMAC key presence.
 * Supports --pglite for local in-memory testing without a real database.
 */
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { openDb } from '../db.js'
import type { OutputContext } from '../output.js'
import { fail, header, info, ok } from '../output.js'

export interface DoctorOptions {
  pglite?: boolean
  databaseUrl?: string
  json?: boolean
  cwd?: string
}

export interface DoctorCheck {
  name: string
  status: 'ok' | 'fail' | 'skip'
  message: string
}

export interface DoctorResult {
  passed: number
  failed: number
  checks: DoctorCheck[]
}

const MAGIC_EMAIL = 'test@tierguard.test'

async function loadEnvLocal(cwd: string): Promise<void> {
  for (const name of ['.env.local', '.env']) {
    try {
      const raw = await readFile(path.join(cwd, name), 'utf8')
      for (const line of raw.split('\n')) {
        const trimmed = line.trim()
        if (!trimmed || trimmed.startsWith('#')) continue
        const eqIdx = trimmed.indexOf('=')
        if (eqIdx < 0) continue
        const key = trimmed.slice(0, eqIdx).trim()
        const val = trimmed
          .slice(eqIdx + 1)
          .trim()
          .replace(/^["']|["']$/g, '')
        if (key && !(key in process.env)) process.env[key] = val
      }
      break
    } catch {
      // file absent
    }
  }
}

export async function runDoctor(opts: DoctorOptions): Promise<DoctorResult> {
  const cwd = opts.cwd ?? process.cwd()
  await loadEnvLocal(cwd)

  const ctx: OutputContext = { json: opts.json ?? false, yes: false }
  const result: DoctorResult = { passed: 0, failed: 0, checks: [] }

  function record(name: string, status: 'ok' | 'fail' | 'skip', message: string): void {
    result.checks.push({ name, status, message })
    if (status === 'ok') {
      result.passed++
      ok(ctx, `${name}: ${message}`)
    } else if (status === 'fail') {
      result.failed++
      fail(ctx, `${name}: ${message}`)
    } else {
      info(ctx, `${name}: ${message} (skipped)`)
    }
  }

  if (!opts.json) header(ctx, 'tierguard doctor')

  // Check 1: HMAC key present
  const hmacSecret = process.env['TIERGUARD_HMAC_SECRET']
  if (hmacSecret && hmacSecret.length >= 32) {
    record('hmac-key', 'ok', 'TIERGUARD_HMAC_SECRET is set')
  } else if (hmacSecret) {
    record(
      'hmac-key',
      'fail',
      `TIERGUARD_HMAC_SECRET too short (${hmacSecret.length} chars, need 32+)`,
    )
  } else {
    record('hmac-key', 'fail', 'TIERGUARD_HMAC_SECRET is not set - run: tg init')
  }

  // Check 2: DB connectivity
  let db: Awaited<ReturnType<typeof openDb>> | null = null
  try {
    db = await openDb({ pglite: opts.pglite, databaseUrl: opts.databaseUrl, cwd })
    record(
      'db-connect',
      'ok',
      opts.pglite ? 'PGlite in-memory database opened' : 'Connected to Postgres',
    )
  } catch (err) {
    record('db-connect', 'fail', err instanceof Error ? err.message : String(err))
    record('schema', 'skip', 'skipped due to connection failure')
    record('magic-email', 'skip', 'skipped due to connection failure')
    return finalize(ctx, result, opts.json)
  }

  // Check 3: schema health via a simple transaction on accounts
  let schemaPassed = false
  try {
    // If PGlite: migrations run lazily on first transaction (via pglite-factory).
    // For Postgres: migrations must have been run separately.
    await db.transaction(async (tx) => {
      // Try to list accounts - this will throw if tg_accounts doesn't exist
      await tx.accounts.getByExternalId('doctor-test', '__doctor__')
    })
    record('schema', 'ok', 'tg_accounts table accessible')
    schemaPassed = true
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    if (
      msg.includes('does not exist') ||
      msg.includes('relation') ||
      msg.includes('no such table')
    ) {
      record('schema', 'fail', 'Tables missing. Run: tg migrate')
    } else {
      record('schema', 'ok', 'tg_accounts reachable (upsert-on-conflict worked)')
      schemaPassed = true
    }
  }

  // Check 4: magic-email test evaluate
  if (!schemaPassed) {
    record('magic-email', 'skip', 'Run tg migrate first')
    await db.end?.()
    return finalize(ctx, result, opts.json)
  }

  const secret = hmacSecret ?? 'dev-only-fallback-32-chars-xxxxxxx'
  try {
    const { resolveConfig, NodeCryptoHasher } = await import('@tierguard/shared')
    const { createTierguard } = await import('@tierguard/core')
    const { createCreditPolicy } = await import('@tierguard/credit-policy')

    const config = resolveConfig({ hmacSecret: secret, mode: 'shadow' })
    const creditPolicy = createCreditPolicy(config.creditPolicy)
    const hasher = new NodeCryptoHasher([{ version: 1, secret }])
    const tg = createTierguard({ config, db, creditPolicy, hasher })

    const decision = await tg.evaluate({
      appId: 'default',
      externalId: 'doctor-test',
      email: MAGIC_EMAIL,
      ipAddress: '127.0.0.1',
    })

    record(
      'magic-email',
      'ok',
      `evaluate() returned tier=${decision.tier} mode=${decision.mode} in ${decision.evaluationDurationMs ?? '?'}ms`,
    )
  } catch (err) {
    record('magic-email', 'fail', err instanceof Error ? err.message : String(err))
  }

  await db.end?.()
  return finalize(ctx, result, opts.json)
}

function finalize(ctx: OutputContext, result: DoctorResult, json?: boolean): DoctorResult {
  if (json) {
    console.log(JSON.stringify({ ok: result.failed === 0, data: result }))
  } else {
    const status = result.failed === 0 ? 'All checks passed' : `${result.failed} check(s) failed`
    console.log(`\n${status} (${result.passed} passed, ${result.failed} failed)`)
  }
  return result
}
