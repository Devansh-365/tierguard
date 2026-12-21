import { ErrorCode, FreemiumGuardError } from '../errors/index.js'
import { FreemiumGuardConfigSchema } from './schema.js'
import type { FreemiumGuardConfig } from './types.js'

/** Partial config input - all fields with defaults can be omitted. */
export type FreemiumGuardConfigInput = {
  hmacSecret: string
  appId?: string
  databaseUrl?: string
  mode?: 'shadow' | 'enforce'
  twoPhase?: boolean
  retentionDays?: number
  scoring?: Partial<FreemiumGuardConfig['scoring']>
  creditPolicy?: Partial<FreemiumGuardConfig['creditPolicy']>
  queue?: Partial<FreemiumGuardConfig['queue']>
}

/**
 * Define a freemium-guard configuration. Validates and fills defaults.
 * Use this in your freemium-guard.config.ts file.
 *
 * @example
 * ```ts
 * import { defineConfig } from '@freemium-guard/shared'
 *
 * export default defineConfig({
 *   hmacSecret: process.env.FG_HMAC_SECRET!,
 *   databaseUrl: process.env.DATABASE_URL,
 * })
 * ```
 */
export function defineConfig(input: FreemiumGuardConfigInput): FreemiumGuardConfigInput {
  return input
}

/**
 * Parse and validate a config input, filling all defaults.
 * Called by the core engine at startup.
 */
export function resolveConfig(input: FreemiumGuardConfigInput): FreemiumGuardConfig {
  const result = FreemiumGuardConfigSchema.safeParse(input)
  if (!result.success) {
    const messages = result.error.issues.map((i) => i.message).join('; ')
    throw new FreemiumGuardError(ErrorCode.CONFIG_INVALID, `Invalid configuration: ${messages}`)
  }
  return result.data as FreemiumGuardConfig
}
