# @freemium-guard/browser-sdk-botd

Optional bot-detection plugin for `@freemium-guard/browser-sdk`. Wraps `@fingerprintjs/botd` and extends the signup payload with a bot verdict.

BotD is lazy-loaded via dynamic import, so it does not add to initial page weight unless detection is triggered.

## Size note

This wrapper is under 1 KB gzipped. `@fingerprintjs/botd` itself is approximately 15 KB gzipped. The plan's 8 KB advisory target cannot be met when botd is fully bundled.

**Recommendation:** declare `@fingerprintjs/botd` as an external/peer dependency and let your bundler (Vite, Next.js, Webpack) handle code-splitting. The lazy `import()` in this plugin makes code-splitting automatic in most bundlers.

## Installation

```bash
pnpm add @freemium-guard/browser-sdk-botd @fingerprintjs/botd
```

## Usage

```ts
import { init, getSignupPayload } from '@freemium-guard/browser-sdk'
import { extendWithBotd } from '@freemium-guard/browser-sdk-botd'

await init({ consent: true })

const base = await getSignupPayload()
if (base) {
  const payload = await extendWithBotd(base)
  // payload.botdVerdict: { bot: false } | null

  if (payload.botdVerdict?.bot) {
    // Optionally block or flag the signup before it hits your server
  }

  await fetch('/api/auth/signup', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-fg-fingerprint': payload.fingerprintHash,
      ...(payload.challengeToken ? { 'x-fg-challenge': payload.challengeToken } : {}),
    },
    body: JSON.stringify(payload),
  })
}
```

## API

### `runBotd(config?: BotdPluginConfig): Promise<BotdVerdict | null>`

Loads and runs BotD. Returns `{ bot: boolean }` or `null` on failure.

### `extendWithBotd(payload: SignupPayload, config?: BotdPluginConfig): Promise<BotdSignupPayload>`

Extends a `SignupPayload` from `getSignupPayload()` with the `botdVerdict` field.

### `BotdPluginConfig`

| Field    | Type      | Default | Description                              |
| -------- | --------- | ------- | ---------------------------------------- |
| `silent` | `boolean` | `false` | Suppress errors when botd fails to load. |

## Graceful degradation

When BotD cannot be loaded (network error, CSP block, test environment), `runBotd` returns `null` and `extendWithBotd` sets `botdVerdict: null`. The signup flow continues normally. The freemium-guard server scores the bot signal as absent rather than present.
