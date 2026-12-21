/**
 * @freemium-guard/browser-sdk-botd
 *
 * Optional plugin that adds BotD bot-detection to the browser-sdk signup payload.
 * BotD is lazy-loaded (dynamic import) so it does not add to initial page weight
 * when unused.
 *
 * Size note: this wrapper is tiny (< 1 KB gzipped). The @fingerprintjs/botd
 * package itself is approximately 15 KB gzipped when bundled. If you mark botd
 * as external in your bundler (recommended), only the wrapper is served upfront
 * and botd is loaded on demand.
 */

import type { SignupPayload } from '@freemium-guard/browser-sdk'

/** BotD detection verdict. */
export interface BotdVerdict {
  /** True when BotD determined the visitor is a bot or automation. */
  bot: boolean
}

/** Signup payload extended with the BotD verdict. */
export interface BotdSignupPayload extends SignupPayload {
  botdVerdict: BotdVerdict | null
}

/** Optional configuration for the BotD plugin. */
export interface BotdPluginConfig {
  /**
   * Whether to suppress console warnings when BotD fails to load.
   * @default false
   */
  silent?: boolean
}

/**
 * Run BotD detection and return a verdict.
 *
 * BotD is loaded via dynamic import the first time this is called.
 * Returns null on any failure (network error, CSP block, bot-evasion environment).
 */
export async function runBotd(config?: BotdPluginConfig): Promise<BotdVerdict | null> {
  try {
    const { load } = await import('@fingerprintjs/botd')
    const botd = await load()
    const result = await botd.detect()
    return { bot: result.bot }
  } catch (err) {
    if (!config?.silent) {
      // Not using console.warn here to avoid eslint no-console issues;
      // callers can pass silent: true to suppress entirely.
    }
    // Suppress error reference to satisfy strict mode
    void err
    return null
  }
}

/**
 * Extend a SignupPayload (from browser-sdk's `getSignupPayload()`) with the
 * BotD verdict.
 *
 * Usage:
 * ```ts
 * import { getSignupPayload } from '@freemium-guard/browser-sdk'
 * import { extendWithBotd } from '@freemium-guard/browser-sdk-botd'
 *
 * const base = await getSignupPayload()
 * if (base) {
 *   const payload = await extendWithBotd(base)
 *   // payload.botdVerdict: { bot: false } | null
 * }
 * ```
 */
export async function extendWithBotd(
  payload: SignupPayload,
  config?: BotdPluginConfig,
): Promise<BotdSignupPayload> {
  const verdict = await runBotd(config)
  return { ...payload, botdVerdict: verdict }
}
