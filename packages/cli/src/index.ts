/**
 * @freemium-guard/cli
 *
 * CLI toolchain for freemium-guard. Provides `freemium-guard` and `fg` binaries.
 *
 * Usage: fg <command> [options]
 *
 * Run `fg --help` for a list of commands.
 */

import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Command } from 'commander'
import { runAccountInspect, runAccountOverride } from './commands/account.js'
import { runAdd } from './commands/add.js'
import {
  runClusterApprove,
  runClusterBan,
  runClusterInspect,
  runClusterSplit,
  runClustersList,
} from './commands/clusters.js'
import { runDoctor } from './commands/doctor.js'
import { runGenerate } from './commands/generate.js'
import { runGrantsList, runGrantUnfreeze } from './commands/grants.js'
import { runInit } from './commands/init.js'
import { runMigrate } from './commands/migrate.js'
import { runShadowReport } from './commands/shadow-report.js'
import { runSweep } from './commands/sweep.js'

export const PACKAGE_NAME = '@freemium-guard/cli'

const program = new Command()

program.name('fg').description('freemium-guard CLI - protect your SaaS free tier').version('0.0.1')

// Global options available on all commands
program
  .option('--json', 'Output as machine-readable JSON (for AI agents)')
  .option('--yes', 'Non-interactive mode (skip confirmations)')
  .option('--database-url <url>', 'Postgres connection string (overrides DATABASE_URL)')
  .option('--pglite', 'Use in-memory PGlite database (for local testing)')
  .option('--app-id <id>', 'App ID to scope operations (default: "default")')

// ─── init ───────────────────────────────────────────────────────────────────

program
  .command('init')
  .description('Scaffold freemium-guard into an existing project')
  .option('--framework <name>', 'Force framework (next, express, fastify)')
  .option('--auth <name>', 'Force auth library (better-auth, next-auth, supabase, clerk)')
  .action(async (options: Record<string, string>) => {
    const global = program.opts<{ json?: boolean; yes?: boolean; databaseUrl?: string }>()
    await runInit({
      framework: options['framework'],
      auth: options['auth'],
      yes: global.yes ?? false,
      json: global.json ?? false,
      databaseUrl: global.databaseUrl,
    })
  })

// ─── migrate ─────────────────────────────────────────────────────────────────

program
  .command('migrate')
  .description('Run freemium-guard migrations against a Postgres database')
  .action(async () => {
    const global = program.opts<{ json?: boolean; databaseUrl?: string }>()
    await runMigrate({ json: global.json, databaseUrl: global.databaseUrl })
  })

// ─── generate ────────────────────────────────────────────────────────────────

program
  .command('generate')
  .description('Output migration SQL for ORM users')
  .option('--adapter <name>', 'ORM adapter: drizzle, prisma, kysely, sql (default: sql)')
  .action(async (options: Record<string, string>) => {
    const global = program.opts<{ json?: boolean }>()
    await runGenerate({
      adapter: (options['adapter'] as 'drizzle' | 'prisma' | 'kysely' | 'sql') ?? 'sql',
      json: global.json,
    })
  })

// ─── doctor ──────────────────────────────────────────────────────────────────

program
  .command('doctor')
  .description('Check DB connectivity, schema health, and HMAC key presence')
  .action(async () => {
    const global = program.opts<{
      json?: boolean
      databaseUrl?: string
      pglite?: boolean
    }>()
    await runDoctor({
      json: global.json,
      databaseUrl: global.databaseUrl,
      pglite: global.pglite,
    })
  })

// ─── clusters ────────────────────────────────────────────────────────────────

const clusters = program.command('clusters').description('Manage account clusters')

clusters
  .command('list')
  .description('List clusters')
  .option('--status <status>', 'Filter by status: active, flagged, frozen, reviewed, banned')
  .action(async (options: Record<string, string>) => {
    const global = program.opts<{
      json?: boolean
      databaseUrl?: string
      pglite?: boolean
      appId?: string
    }>()
    await runClustersList({
      status: options['status'],
      appId: global.appId,
      json: global.json,
      databaseUrl: global.databaseUrl,
      pglite: global.pglite,
    })
  })

// ─── cluster (singular) ───────────────────────────────────────────────────────

const cluster = program.command('cluster').description('Inspect or act on a single cluster')

cluster
  .command('inspect <clusterId>')
  .description('Show cluster details')
  .action(async (clusterId: string) => {
    const global = program.opts<{
      json?: boolean
      databaseUrl?: string
      pglite?: boolean
    }>()
    await runClusterInspect({
      clusterId,
      json: global.json,
      databaseUrl: global.databaseUrl,
      pglite: global.pglite,
    })
  })

cluster
  .command('ban <clusterId>')
  .description('Ban a cluster and all its accounts')
  .action(async (clusterId: string) => {
    const global = program.opts<{
      json?: boolean
      yes?: boolean
      databaseUrl?: string
      pglite?: boolean
    }>()
    await runClusterBan({
      clusterId,
      json: global.json,
      yes: global.yes,
      databaseUrl: global.databaseUrl,
      pglite: global.pglite,
    })
  })

cluster
  .command('approve <clusterId>')
  .description('Approve a flagged/frozen cluster')
  .action(async (clusterId: string) => {
    const global = program.opts<{
      json?: boolean
      yes?: boolean
      databaseUrl?: string
      pglite?: boolean
    }>()
    await runClusterApprove({
      clusterId,
      json: global.json,
      yes: global.yes,
      databaseUrl: global.databaseUrl,
      pglite: global.pglite,
    })
  })

cluster
  .command('split <clusterId>')
  .description('Emergency split: move specified accounts into a new cluster (CR2)')
  .requiredOption('--accounts <ids>', 'Comma-separated account IDs to move')
  .action(async (clusterId: string, options: Record<string, string>) => {
    const global = program.opts<{
      json?: boolean
      yes?: boolean
      databaseUrl?: string
      pglite?: boolean
      appId?: string
    }>()
    await runClusterSplit({
      clusterId,
      accounts: options['accounts'] ?? '',
      appId: global.appId,
      json: global.json,
      yes: global.yes,
      databaseUrl: global.databaseUrl,
      pglite: global.pglite,
    })
  })

// ─── account ─────────────────────────────────────────────────────────────────

const account = program.command('account').description('Inspect or override a single account')

account
  .command('inspect <accountId>')
  .description('Show account details, risk score, and cluster')
  .action(async (accountId: string) => {
    const global = program.opts<{
      json?: boolean
      databaseUrl?: string
      pglite?: boolean
    }>()
    await runAccountInspect({
      accountId,
      json: global.json,
      databaseUrl: global.databaseUrl,
      pglite: global.pglite,
    })
  })

account
  .command('override <accountId>')
  .description('Manually set an account risk tier (false positive correction)')
  .requiredOption('--tier <tier>', 'allow | allow_reduced | step_up | hold | deny')
  .requiredOption('--reason <text>', 'Reason for the override (logged to decisions table)')
  .action(async (accountId: string, options: Record<string, string>) => {
    const global = program.opts<{
      json?: boolean
      databaseUrl?: string
      pglite?: boolean
    }>()
    await runAccountOverride({
      accountId,
      tier: options['tier'] ?? '',
      reason: options['reason'] ?? '',
      json: global.json,
      databaseUrl: global.databaseUrl,
      pglite: global.pglite,
    })
  })

// ─── shadow-report ───────────────────────────────────────────────────────────

program
  .command('shadow-report')
  .description('Show what shadow mode would have blocked in a time window')
  .option('--since <duration>', 'Time window, e.g. 7d, 24h, 30m (default: 7d)')
  .action(async (options: Record<string, string>) => {
    const global = program.opts<{
      json?: boolean
      databaseUrl?: string
      pglite?: boolean
      appId?: string
    }>()
    await runShadowReport({
      since: options['since'],
      appId: global.appId,
      json: global.json,
      databaseUrl: global.databaseUrl,
      pglite: global.pglite,
    })
  })

// ─── grants ──────────────────────────────────────────────────────────────────

const grants = program.command('grants').description('Manage credit grants')

grants
  .command('list')
  .description('List grants for an account')
  .requiredOption('--account <accountId>', 'Account ID')
  .action(async (options: Record<string, string>) => {
    const global = program.opts<{
      json?: boolean
      databaseUrl?: string
      pglite?: boolean
      appId?: string
    }>()
    await runGrantsList({
      accountId: options['account'],
      appId: global.appId,
      json: global.json,
      databaseUrl: global.databaseUrl,
      pglite: global.pglite,
    })
  })

grants
  .command('unfreeze <grantId>')
  .description('Manually unfreeze a frozen grant (UD5)')
  .action(async (grantId: string) => {
    const global = program.opts<{
      json?: boolean
      databaseUrl?: string
      pglite?: boolean
    }>()
    await runGrantUnfreeze({
      grantId,
      json: global.json,
      databaseUrl: global.databaseUrl,
      pglite: global.pglite,
    })
  })

// ─── sweep ───────────────────────────────────────────────────────────────────

program
  .command('sweep')
  .description('Run releaseDue, clawbacks, and merge recheck once (use from cron)')
  .action(async () => {
    const global = program.opts<{
      json?: boolean
      databaseUrl?: string
      pglite?: boolean
      appId?: string
    }>()
    await runSweep({
      appId: global.appId,
      json: global.json,
      databaseUrl: global.databaseUrl,
      pglite: global.pglite,
    })
  })

// ─── add ─────────────────────────────────────────────────────────────────────

program
  .command('add <component>')
  .description('Copy a registry component into your project (shadcn-style)')
  .option('--force', 'Overwrite existing file')
  .option('--out-dir <dir>', 'Override destination directory')
  .action(async (component: string, options: Record<string, string | boolean>) => {
    const global = program.opts<{ json?: boolean }>()
    await runAdd({
      component,
      force: options['force'] === true,
      outDir: options['outDir'] as string | undefined,
      json: global.json,
    })
  })

// Guard: only parse when this file is the main entry point (not when imported in tests)
const thisFile = fileURLToPath(import.meta.url)
const mainFile = process.argv[1] ? path.resolve(process.argv[1]) : ''
if (thisFile === mainFile || thisFile.replace(/\.ts$/, '.js') === mainFile) {
  program.parse()
}
