# @freemium-guard/browser-sdk

Lightweight browser fingerprinting SDK for freemium-guard. Collects device signals, hashes them client-side with SubtleCrypto SHA-256, requests a server-issued challenge token, and assembles a signup payload ready to send to your backend.

Bundle size target: under 15 KB gzipped. No runtime dependencies.

## Privacy

No raw PII leaves the browser. Canvas and audio fingerprint values are SHA-256 hashed before they enter any payload. The device cookie is server-set HttpOnly and is never read or written by this SDK. The SDK never sends data without explicit consent.

## Installation

```bash
pnpm add @freemium-guard/browser-sdk
```

## Usage

### 1. Initialize with consent

Call `init` once per page load, as early as possible, so collection runs in the background before the user reaches the signup form.

```ts
import { init } from '@freemium-guard/browser-sdk'

// Call after the user accepts your privacy policy or cookie consent banner.
await init({
  consent: true,
  challengeEndpoint: '/api/fg/challenge', // default
})
```

When `consent` is `false` (or `init` has not been called), every getter returns `null` and no network requests are made.

### 2. Attach to a signup fetch

```ts
import { getSignupPayload } from '@freemium-guard/browser-sdk'

async function handleSignup(formData: FormData) {
  const fg = await getSignupPayload()

  await fetch('/api/auth/signup', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(fg
        ? {
            'x-fg-fingerprint': fg.fingerprintHash,
            ...(fg.challengeToken ? { 'x-fg-challenge': fg.challengeToken } : {}),
          }
        : {}),
    },
    body: JSON.stringify({ ...Object.fromEntries(formData), fg }),
  })
}
```

### 3. Or use the header helper

```ts
import { getSignupHeaders } from '@freemium-guard/browser-sdk'

const headers = await getSignupHeaders()
// { 'x-fg-fingerprint': '...', 'x-fg-challenge': '...' }
```

### 4. Or append hidden form fields

```ts
import { appendHiddenFormFields } from '@freemium-guard/browser-sdk'

const form = document.getElementById('signup-form') as HTMLFormElement
await appendHiddenFormFields(form)
// adds <input type="hidden" name="fg_fingerprint" value="...">
// adds <input type="hidden" name="fg_challenge" value="...">
```

## API

### `init(config: BrowserSdkConfig): Promise<void>`

Initialize the SDK. Resets all cached state on each call.

| Field               | Type      | Default               | Description                             |
| ------------------- | --------- | --------------------- | --------------------------------------- |
| `consent`           | `boolean` | required              | Consent gate. No collection when false. |
| `challengeEndpoint` | `string \| null` | `'/api/fg/challenge'` | POST endpoint for challenge tokens. `null` skips the challenge. |

### `getFingerprint(): Promise<FingerprintResult | null>`

Returns the fingerprint result with the SHA-256 hash and individual component values.

### `getSignupPayload(): Promise<SignupPayload | null>`

Returns the full payload: fingerprint hash, component summary (no raw canvas/audio), and challenge token.

### `getSignupHeaders(): Promise<Record<string, string>>`

Returns HTTP headers ready to spread into a fetch call.

### `appendHiddenFormFields(form: HTMLFormElement): Promise<void>`

Appends `fg_fingerprint` and `fg_challenge` hidden fields to a form element.

## Device signals collected

| Signal                  | Notes                                                |
| ----------------------- | ---------------------------------------------------- |
| Canvas                  | Rendered as SHA-256, never raw image data            |
| WebGL vendor / renderer | Extracted from WEBGL_debug_renderer_info extension   |
| Audio                   | OfflineAudioContext output hash                      |
| Fonts                   | Probes 15 common font names via document.fonts.check |
| Screen                  | width x height x colorDepth x devicePixelRatio       |
| Timezone                | Intl.DateTimeFormat().resolvedOptions().timeZone     |
| Languages               | navigator.languages                                  |
| Hardware concurrency    | navigator.hardwareConcurrency                        |
| Platform                | navigator.platform                                   |

All component collection is wrapped in try/catch. When an API is blocked (canvas CSP, WebGL disabled, AudioWorklet unavailable), that component degrades to an empty string and the remaining components still contribute to the hash.

## Size budget

```bash
pnpm build && pnpm size
```

Target: under 15 KB gzipped (wrapper + no runtime deps). Run `pnpm size` after build to verify.
