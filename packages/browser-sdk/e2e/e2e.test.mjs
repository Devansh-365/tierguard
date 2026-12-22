/**
 * e2e tests for @freemium-guard/browser-sdk and @freemium-guard/browser-sdk-botd.
 *
 * Run after build: node e2e/e2e.test.mjs  (or pnpm test:e2e from packages/browser-sdk)
 *
 * Uses headless Chrome via Puppeteer and a plain Node http server.
 * Needs Puppeteer and a local Chrome. Puppeteer is not a dependency of this package:
 * set PUPPETEER_PATH to an installed copy (or install it globally) and CHROME_PATH
 * if Chrome is not in the default macOS location.
 */

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import http from 'node:http'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'

const __dirname = dirname(fileURLToPath(import.meta.url))
const require = createRequire(import.meta.url)

const puppeteer = require(process.env.PUPPETEER_PATH ?? 'puppeteer')

// --- Paths ---
const SDK_DIST = resolve(__dirname, '../dist/index.js')
const BOTD_WRAPPER_DIST = resolve(__dirname, '../../browser-sdk-botd/dist/index.js')
const botdRequire = createRequire(resolve(__dirname, '../../browser-sdk-botd/package.json'))
const BOTD_ESM = resolve(
  dirname(botdRequire.resolve('@fingerprintjs/botd/package.json')),
  'dist/botd.esm.js',
)
const CHROME_EXE =
  process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

// --- File contents (read once at startup) ---
const sdkContent = readFileSync(SDK_DIST, 'utf8')
const botdWrapperContent = readFileSync(BOTD_WRAPPER_DIST, 'utf8')
const botdEsmContent = readFileSync(BOTD_ESM, 'utf8')

// --- Size measurement ---
function measureSizes() {
  const sdkRaw = readFileSync(SDK_DIST)
  const sdkGz = gzipSync(sdkRaw)
  const wrapperRaw = readFileSync(BOTD_WRAPPER_DIST)
  const wrapperGz = gzipSync(wrapperRaw)
  return {
    sdk: { rawBytes: sdkRaw.length, gzBytes: sdkGz.length, gzKb: (sdkGz.length / 1024).toFixed(2) },
    botdWrapper: {
      rawBytes: wrapperRaw.length,
      gzBytes: wrapperGz.length,
      gzKb: (wrapperGz.length / 1024).toFixed(2),
    },
  }
}

// --- HTML pages served in-process ---
function makeHtml(opts = {}) {
  const { withBotd = false } = opts
  return `<!DOCTYPE html>
<html>
<head>
  <script type="importmap">
  {"imports": {"@fingerprintjs/botd": "/botd.js"}}
  </script>
</head>
<body>
<script type="module">
import { init, getSignupPayload } from '/sdk.js';
${withBotd ? `import { extendWithBotd } from '/botd-wrapper.js';` : ''}

window.__runSdkTest = async () => {
  const t0 = performance.now();
  await init({ consent: true, challengeEndpoint: '/api/fg/challenge' });
  const initMs = performance.now() - t0;
  const t1 = performance.now();
  const payload = await getSignupPayload();
  const payloadMs = performance.now() - t1;
  return { payload, initMs, payloadMs };
};

window.__runNoConsentTest = async () => {
  await init({ consent: false });
  return await getSignupPayload();
};

${
  withBotd
    ? `window.__runBotdTest = async () => {
  const basePayload = {
    fingerprintHash: 'aaaa',
    componentSummary: {},
    challengeToken: null,
    collectedAt: Date.now(),
  };
  const result = await extendWithBotd(basePayload, { silent: true });
  return result.botdVerdict;
};`
    : ''
}

window.__sdkReady = true;
</script>
</body>
</html>`
}

// --- HTTP server ---
function startServer() {
  const server = http.createServer((req, res) => {
    const url = req.url ?? '/'

    if (url === '/sdk.js') {
      res.writeHead(200, { 'content-type': 'application/javascript' })
      return res.end(sdkContent)
    }
    if (url === '/botd-wrapper.js') {
      res.writeHead(200, { 'content-type': 'application/javascript' })
      return res.end(botdWrapperContent)
    }
    if (url === '/botd.js') {
      res.writeHead(200, { 'content-type': 'application/javascript' })
      return res.end(botdEsmContent)
    }
    if (url === '/api/fg/challenge' && req.method === 'POST') {
      let body = ''
      req.on('data', (c) => {
        body += c
      })
      req.on('end', () => {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ token: 'mock-challenge-token-xyz' }))
      })
      return
    }
    if (url === '/') {
      res.writeHead(200, { 'content-type': 'text/html' })
      return res.end(makeHtml())
    }
    if (url === '/with-botd') {
      res.writeHead(200, { 'content-type': 'text/html' })
      return res.end(makeHtml({ withBotd: true }))
    }
    res.writeHead(404)
    res.end('not found')
  })

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      resolve({ server, port })
    })
  })
}

// --- Lightweight test runner ---
let passed = 0
let failed = 0

function check(label, fn) {
  try {
    fn()
    console.log(`  PASS  ${label}`)
    passed++
  } catch (err) {
    console.log(`  FAIL  ${label}`)
    console.log(`        ${err.message}`)
    failed++
  }
}

// --- Main ---
async function run() {
  console.log('\n=== @freemium-guard/browser-sdk e2e ===\n')

  // 1. Size check (pure Node, no browser needed)
  console.log('[1] Gzipped bundle sizes')
  const sizes = measureSizes()
  console.log(`    browser-sdk:        ${sizes.sdk.gzKb} KB gzipped  (README budget: < 15 KB)`)
  console.log(
    `    browser-sdk-botd:   ${sizes.botdWrapper.gzKb} KB gzipped  (README claim: < 1 KB)`,
  )
  check('browser-sdk gzipped size is under the 15 KB README budget', () => {
    assert.ok(sizes.sdk.gzBytes < 15 * 1024, `actual: ${sizes.sdk.gzKb} KB`)
  })
  check('browser-sdk-botd wrapper gzipped size is under 1 KB as README claims', () => {
    assert.ok(sizes.botdWrapper.gzBytes < 1024, `actual: ${sizes.botdWrapper.gzKb} KB`)
  })

  // Start infrastructure
  const { server, port } = await startServer()
  const BASE = `http://127.0.0.1:${port}`

  const browser = await puppeteer.launch({
    headless: 'new',
    executablePath: CHROME_EXE,
    args: ['--no-sandbox'],
  })

  try {
    // 2. Payload shape, timing, cookies, localStorage, network isolation
    console.log('\n[2] Payload shape, timing, isolation (single page load)')
    const page = await browser.newPage()
    const requests = []
    page.on('request', (r) => requests.push(r.url()))

    await page.goto(`${BASE}/`, { waitUntil: 'networkidle0' })
    await page.waitForFunction(() => window.__sdkReady === true)

    const { payload, initMs, payloadMs } = await page.evaluate(() => window.__runSdkTest())

    console.log(`    init() wall time: ${initMs.toFixed(0)} ms`)
    console.log(`    getSignupPayload() post-init: ${payloadMs.toFixed(0)} ms`)

    check('payload is not null', () => assert.ok(payload !== null, 'got null'))
    check('fingerprintHash is a 64-char lowercase hex string', () => {
      assert.match(payload.fingerprintHash, /^[0-9a-f]{64}$/)
    })
    check('collectedAt is within 60 s of now', () => {
      assert.ok(Math.abs(payload.collectedAt - Date.now()) < 60_000)
    })
    check(
      'componentSummary contains screen, timezone, languages, hardwareConcurrency, platform',
      () => {
        const cs = payload.componentSummary
        for (const f of ['screen', 'timezone', 'languages', 'hardwareConcurrency', 'platform']) {
          assert.ok(f in cs, `missing field: ${f}`)
        }
      },
    )
    check('componentSummary omits canvas and audio (hashed PII fields)', () => {
      assert.ok(!('canvas' in payload.componentSummary), 'canvas present in summary')
      assert.ok(!('audio' in payload.componentSummary), 'audio present in summary')
    })
    check('challengeToken equals the mock value from our server', () => {
      assert.equal(payload.challengeToken, 'mock-challenge-token-xyz')
    })
    check('getSignupPayload() returns in < 200 ms when called after init() (cached)', () => {
      assert.ok(payloadMs < 200, `took ${payloadMs.toFixed(0)} ms`)
    })

    const cookies = await page.cookies()
    check('no cookies are set', () => {
      assert.equal(cookies.length, 0, `cookies: ${cookies.map((c) => c.name).join(', ')}`)
    })

    const lsLength = await page.evaluate(() => localStorage.length)
    check('localStorage is untouched', () => {
      assert.equal(lsLength, 0, `${lsLength} entries in localStorage`)
    })

    // The only expected requests: GET /, GET /sdk.js, POST /api/fg/challenge
    // Exclude favicon.ico which Chrome requests automatically for every page.
    const unexpected = requests.filter(
      (u) =>
        !u.endsWith('/') &&
        !u.includes('/sdk.js') &&
        !u.includes('/api/fg/challenge') &&
        !u.includes('/favicon.ico'),
    )
    check('no unexpected network requests (only page + sdk.js + challenge POST)', () => {
      assert.equal(unexpected.length, 0, `unexpected: ${unexpected.join(', ')}`)
    })
    check('challenge POST was made to /api/fg/challenge', () => {
      assert.ok(requests.some((u) => u.includes('/api/fg/challenge')))
    })

    const noConsentResult = await page.evaluate(() => window.__runNoConsentTest())
    check('getSignupPayload() returns null when consent is false', () => {
      assert.equal(noConsentResult, null)
    })

    await page.close()

    // 3. Cross-reload and cross-context field stability
    console.log('\n[3] Field stability: same-profile reloads vs fresh incognito contexts')

    async function collectPayload(ctx) {
      const p = await ctx.newPage()
      await p.goto(`${BASE}/`, { waitUntil: 'networkidle0' })
      await p.waitForFunction(() => window.__sdkReady === true)
      const { payload: fp } = await p.evaluate(() => window.__runSdkTest())
      await p.close()
      return fp
    }

    // Two reloads in the default (non-incognito) context
    const payR1 = await collectPayload(browser.defaultBrowserContext())
    const payR2 = await collectPayload(browser.defaultBrowserContext())

    // Two fresh incognito contexts
    const ctxA = await browser.createBrowserContext()
    const ctxB = await browser.createBrowserContext()
    const payI1 = await collectPayload(ctxA)
    const payI2 = await collectPayload(ctxB)
    await ctxA.close()
    await ctxB.close()

    // Enumerate all scalar payload fields we can compare
    const topFields = ['fingerprintHash', 'challengeToken']
    const summaryFields = Object.keys(payR1.componentSummary).map((k) => `componentSummary.${k}`)
    const allFields = [...topFields, ...summaryFields]

    function fieldVal(p, f) {
      return f.startsWith('componentSummary.') ? p.componentSummary[f.slice(17)] : p[f]
    }

    const stableReloads = allFields.filter((f) => fieldVal(payR1, f) === fieldVal(payR2, f))
    const unstableReloads = allFields.filter((f) => fieldVal(payR1, f) !== fieldVal(payR2, f))
    const stableContexts = allFields.filter((f) => fieldVal(payI1, f) === fieldVal(payI2, f))
    const unstableContexts = allFields.filter((f) => fieldVal(payI1, f) !== fieldVal(payI2, f))

    console.log(`    Stable across same-profile reloads:    ${stableReloads.join(', ')}`)
    if (unstableReloads.length)
      console.log(`    Unstable across same-profile reloads:  ${unstableReloads.join(', ')}`)
    console.log(`    Stable across fresh incognito contexts: ${stableContexts.join(', ')}`)
    if (unstableContexts.length)
      console.log(`    Unstable across fresh incognito ctx:   ${unstableContexts.join(', ')}`)

    check('fingerprintHash is stable across two same-profile page loads', () => {
      assert.equal(payR1.fingerprintHash, payR2.fingerprintHash)
    })

    // 4. BotD lazy loading and verdict
    console.log('\n[4] BotD lazy loading and headless Chrome verdict')

    const pageBotd = await browser.newPage()
    const botdReqs = []
    pageBotd.on('request', (r) => botdReqs.push(r.url()))

    await pageBotd.goto(`${BASE}/with-botd`, { waitUntil: 'networkidle0' })
    await pageBotd.waitForFunction(() => window.__sdkReady === true)

    // Snapshot requests BEFORE invoking runBotd
    const reqsBeforeBotd = [...botdReqs]
    const botdFetchedEarly = reqsBeforeBotd.some((u) => u.includes('/botd.js'))

    check('botd chunk (/botd.js) is NOT fetched before runBotd() is called (lazy)', () => {
      assert.ok(
        !botdFetchedEarly,
        `fetched early: ${reqsBeforeBotd.filter((u) => u.includes('/botd.js'))}`,
      )
    })

    const verdict = await pageBotd.evaluate(() => window.__runBotdTest())

    const botdFetchedAfter = botdReqs.some((u) => u.includes('/botd.js'))
    check('botd chunk IS fetched after runBotd() is called', () => {
      assert.ok(botdFetchedAfter, 'botd.js was never requested')
    })
    check('extendWithBotd returns { bot: boolean } or null (graceful on failure)', () => {
      assert.ok(
        verdict === null || typeof verdict.bot === 'boolean',
        `unexpected: ${JSON.stringify(verdict)}`,
      )
    })

    console.log(`    headless Chrome verdict from @fingerprintjs/botd: ${JSON.stringify(verdict)}`)

    await pageBotd.close()
  } finally {
    await browser.close()
    server.close()
  }

  // Final summary
  console.log(`\n=== ${passed} passed, ${failed} failed ===\n`)
  if (failed > 0) process.exit(1)
}

run().catch((err) => {
  console.error('Fatal error:', err)
  process.exit(1)
})
