/**
 * @freemium-guard/browser-sdk
 *
 * Lightweight browser fingerprinting SDK for freemium-guard.
 * Collects device signals, hashes them client-side with SubtleCrypto SHA-256,
 * requests a server-issued challenge token, and assembles a signup payload.
 *
 * Privacy: no raw PII leaves the browser. Canvas and audio values are
 * SHA-256 hashed before they enter any payload. The device cookie is
 * server-set HttpOnly and is never touched by this SDK.
 *
 * Consent gate: when consent is false (or init has not been called),
 * the SDK collects nothing, makes no network requests, and all getters
 * return null.
 *
 * Size target: < 15 KB gzipped (no runtime dependencies).
 */

/** Collected device component values. Canvas and audio are pre-hashed. */
export interface FingerprintComponents {
  canvas: string
  webGlVendor: string
  webGlRenderer: string
  audio: string
  fonts: string
  screen: string
  timezone: string
  languages: string
  hardwareConcurrency: string
  platform: string
}

/** Result of a fingerprint collection run. */
export interface FingerprintResult {
  /** SHA-256 hex hash of all component values. Stable for the same browser and profile. */
  hash: string
  /** Individual component values (canvas and audio are themselves SHA-256 hashes). */
  components: FingerprintComponents
  /** Unix timestamp (ms) when collection ran. */
  collectedAt: number
}

/** Payload to attach to a signup request. No raw PII is included. */
export interface SignupPayload {
  /** SHA-256 fingerprint hash of device components. */
  fingerprintHash: string
  /**
   * Non-identifying summary fields (screen, timezone, languages, etc.)
   * for server-side scoring. Omits the canvas and audio hashes.
   */
  componentSummary: Partial<FingerprintComponents>
  /**
   * Server-issued single-use challenge token, or null when the endpoint
   * was unreachable or returned an error.
   */
  challengeToken: string | null
  /** Unix timestamp (ms) when the fingerprint was collected. */
  collectedAt: number
}

/** Configuration passed to `init()`. */
export interface BrowserSdkConfig {
  /**
   * Consent gate. When false (or when `init` has not been called), the SDK
   * collects nothing, makes no network requests, and all getters return null.
   */
  consent: boolean
  /**
   * Server endpoint for challenge token requests. Pass `null` to skip the
   * challenge entirely (the payload then carries `challengeToken: null`).
   * @default '/api/fg/challenge'
   */
  challengeEndpoint?: string | null
}

// --- Module-level state ---

let _config: BrowserSdkConfig | null = null
let _fingerprintPromise: Promise<FingerprintResult | null> | null = null
let _challengeTokenPromise: Promise<string | null> | null = null

/**
 * Initialize the browser SDK.
 *
 * Call once per page load, before any other function. When `consent` is false
 * the SDK does nothing. Re-calling `init` resets all cached state.
 *
 * Collection starts eagerly so results are ready when `getSignupPayload()`
 * is called at form submit time.
 */
export async function init(config: BrowserSdkConfig): Promise<void> {
  _config = config
  _fingerprintPromise = null
  _challengeTokenPromise = null

  if (!config.consent) return

  _fingerprintPromise = collectFingerprint()
  _challengeTokenPromise =
    config.challengeEndpoint === null
      ? Promise.resolve(null)
      : fetchChallengeToken(config.challengeEndpoint ?? '/api/fg/challenge')

  await Promise.allSettled([_fingerprintPromise, _challengeTokenPromise])
}

/**
 * Returns the fingerprint result, or null when consent was not given.
 * Collection runs on demand when called without prior `init`.
 */
export async function getFingerprint(): Promise<FingerprintResult | null> {
  if (!_config?.consent) return null
  if (!_fingerprintPromise) {
    _fingerprintPromise = collectFingerprint()
  }
  return _fingerprintPromise
}

/**
 * Returns the full signup payload to attach to the signup request.
 * Returns null when consent was not given.
 */
export async function getSignupPayload(): Promise<SignupPayload | null> {
  if (!_config?.consent) return null

  const [fp, challengeToken] = await Promise.all([
    getFingerprint(),
    _challengeTokenPromise ?? Promise.resolve(null),
  ])

  if (!fp) return null

  return {
    fingerprintHash: fp.hash,
    componentSummary: buildComponentSummary(fp.components),
    challengeToken,
    collectedAt: fp.collectedAt,
  }
}

/**
 * Returns headers to attach to a signup HTTP request.
 * Returns an empty object when consent was not given.
 *
 * Header names:
 *   `x-fg-fingerprint` - fingerprint hash
 *   `x-fg-challenge`   - challenge token (omitted when null)
 */
export async function getSignupHeaders(): Promise<Record<string, string>> {
  const payload = await getSignupPayload()
  if (!payload) return {}

  const headers: Record<string, string> = {
    'x-fg-fingerprint': payload.fingerprintHash,
  }
  if (payload.challengeToken) {
    headers['x-fg-challenge'] = payload.challengeToken
  }
  return headers
}

/**
 * Appends hidden form fields to `form`.
 *
 * Fields added:
 *   `fg_fingerprint` - fingerprint hash
 *   `fg_challenge`   - challenge token (omitted when null)
 *
 * Does nothing when consent was not given.
 */
export async function appendHiddenFormFields(form: HTMLFormElement): Promise<void> {
  const payload = await getSignupPayload()
  if (!payload) return

  appendHidden(form, 'fg_fingerprint', payload.fingerprintHash)
  if (payload.challengeToken) {
    appendHidden(form, 'fg_challenge', payload.challengeToken)
  }
}

// --- Private implementation ---

function appendHidden(form: HTMLFormElement, name: string, value: string): void {
  const input = document.createElement('input')
  input.type = 'hidden'
  input.name = name
  input.value = value
  form.appendChild(input)
}

async function sha256hex(value: string): Promise<string> {
  const data = new TextEncoder().encode(value)
  const buf = await globalThis.crypto.subtle.digest('SHA-256', data)
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

async function getCanvasHash(): Promise<string> {
  try {
    const canvas = document.createElement('canvas')
    canvas.width = 240
    canvas.height = 60
    const ctx = canvas.getContext('2d')
    if (!ctx) return ''
    ctx.textBaseline = 'alphabetic'
    ctx.fillStyle = '#f60'
    ctx.fillRect(125, 1, 62, 20)
    ctx.fillStyle = '#069'
    ctx.font = '11pt Arial'
    ctx.fillText('FreemiumGuard 1.0', 2, 15)
    ctx.fillStyle = 'rgba(102,204,0,0.7)'
    ctx.font = '18pt Arial'
    ctx.fillText('FreemiumGuard 1.0', 4, 45)
    return await sha256hex(canvas.toDataURL())
  } catch {
    return ''
  }
}

function getWebGlInfo(): { vendor: string; renderer: string } {
  try {
    const canvas = document.createElement('canvas')
    const gl =
      canvas.getContext('webgl') ??
      (canvas.getContext('experimental-webgl') as WebGLRenderingContext | null)
    if (!gl) return { vendor: '', renderer: '' }
    const ext = gl.getExtension('WEBGL_debug_renderer_info')
    if (!ext) return { vendor: '', renderer: '' }
    return {
      vendor: String(gl.getParameter(ext.UNMASKED_VENDOR_WEBGL)),
      renderer: String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)),
    }
  } catch {
    return { vendor: '', renderer: '' }
  }
}

async function getAudioHash(): Promise<string> {
  try {
    const ctx = new OfflineAudioContext(1, 44100, 44100)
    const osc = ctx.createOscillator()
    const comp = ctx.createDynamicsCompressor()
    osc.type = 'triangle'
    osc.frequency.setValueAtTime(10000, ctx.currentTime)
    comp.threshold.setValueAtTime(-50, ctx.currentTime)
    comp.knee.setValueAtTime(40, ctx.currentTime)
    comp.ratio.setValueAtTime(12, ctx.currentTime)
    comp.attack.setValueAtTime(0, ctx.currentTime)
    comp.release.setValueAtTime(0.25, ctx.currentTime)
    osc.connect(comp)
    comp.connect(ctx.destination)
    osc.start(0)
    const buf = await ctx.startRendering()
    const sum = buf
      .getChannelData(0)
      .slice(0, 100)
      .reduce((a: number, v: number) => a + Math.abs(v), 0)
    return await sha256hex(String(sum))
  } catch {
    return ''
  }
}

function getFontsFingerprint(): string {
  try {
    if (typeof document === 'undefined' || !document.fonts?.check) return ''
    const probes = [
      'Arial',
      'Helvetica',
      'Times New Roman',
      'Courier New',
      'Verdana',
      'Georgia',
      'Trebuchet MS',
      'Arial Black',
      'Impact',
      'Comic Sans MS',
      'Calibri',
      'Segoe UI',
      'Tahoma',
      'Lucida Console',
      'Century Gothic',
    ]
    return probes
      .filter((f) => {
        try {
          return document.fonts.check(`12px "${f}"`)
        } catch {
          return false
        }
      })
      .join(',')
  } catch {
    return ''
  }
}

function getScreenFingerprint(): string {
  try {
    const s = globalThis.screen
    return `${String(s.width)}x${String(s.height)}x${String(s.colorDepth)}x${String(globalThis.devicePixelRatio ?? 1)}`
  } catch {
    return ''
  }
}

function getTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone
  } catch {
    return ''
  }
}

function getLanguages(): string {
  try {
    const nav = globalThis.navigator
    const langs = nav.languages?.length ? [...nav.languages] : [nav.language]
    return langs.join(',')
  } catch {
    return ''
  }
}

function getHardwareConcurrency(): string {
  try {
    return String(globalThis.navigator.hardwareConcurrency ?? '')
  } catch {
    return ''
  }
}

function getPlatform(): string {
  try {
    // navigator.platform is deprecated but still widely supported
    return (globalThis.navigator as Navigator & { platform?: string }).platform ?? ''
  } catch {
    return ''
  }
}

async function collectFingerprint(): Promise<FingerprintResult | null> {
  try {
    const [canvasHash, audioHash] = await Promise.all([getCanvasHash(), getAudioHash()])
    const { vendor, renderer } = getWebGlInfo()

    const components: FingerprintComponents = {
      canvas: canvasHash,
      webGlVendor: vendor,
      webGlRenderer: renderer,
      audio: audioHash,
      fonts: getFontsFingerprint(),
      screen: getScreenFingerprint(),
      timezone: getTimezone(),
      languages: getLanguages(),
      hardwareConcurrency: getHardwareConcurrency(),
      platform: getPlatform(),
    }

    const hash = await sha256hex(JSON.stringify(components))
    return { hash, components, collectedAt: Date.now() }
  } catch {
    return null
  }
}

function buildComponentSummary(c: FingerprintComponents): Partial<FingerprintComponents> {
  return {
    screen: c.screen,
    timezone: c.timezone,
    languages: c.languages,
    hardwareConcurrency: c.hardwareConcurrency,
    platform: c.platform,
    fonts: c.fonts,
  }
}

async function fetchChallengeToken(endpoint: string): Promise<string | null> {
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'signup' }),
    })
    if (!res.ok) return null
    const data = (await res.json()) as { token?: string }
    return data.token ?? null
  } catch {
    return null
  }
}
