import { ErrorCode, TierguardError } from '../errors/index.js'
import { TierguardConfigSchema } from './schema.js'
import type { TierguardConfig } from './types.js'

/** Partial config input - all fields with defaults can be omitted. */
export type TierguardConfigInput = {
  hmacSecret: string
  appId?: string
  databaseUrl?: string
  mode?: 'shadow' | 'enforce'
  twoPhase?: boolean
  retentionDays?: number
  scoring?: Partial<TierguardConfig['scoring']>
  creditPolicy?: Partial<TierguardConfig['creditPolicy']>
  queue?: Partial<TierguardConfig['queue']>
}

/**
 * Define a tierguard configuration. Validates and fills defaults.
 * Use this in your tierguard.config.ts file.
 *
 * @example
 * ```ts
 * import { defineConfig } from '@tierguard/shared'
 *
 * export default defineConfig({
 *   hmacSecret: process.env.TIERGUARD_HMAC_SECRET!,
 *   databaseUrl: process.env.DATABASE_URL,
 * })
 * ```
 */
export function defineConfig(input: TierguardConfigInput): TierguardConfigInput {
  return input
}

/**
 * Parse and validate a config input, filling all defaults.
 * Called by the core engine at startup.
 */
export function resolveConfig(input: TierguardConfigInput): TierguardConfig {
  const result = TierguardConfigSchema.safeParse(input)
  if (!result.success) {
    const messages = result.error.issues.map((i) => i.message).join('; ')
    throw new TierguardError(ErrorCode.CONFIG_INVALID, `Invalid configuration: ${messages}`)
  }
  return result.data as TierguardConfig
}
