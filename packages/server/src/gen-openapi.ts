/**
 * Script: generate openapi.json and write it to packages/server/openapi.json.
 *
 * Run after build: `node dist/gen-openapi.js`
 * (This file is compiled by tsup along with index.ts and bin.ts.)
 */

import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { generateOpenApiSpec } from './openapi.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
// Output to packages/server/openapi.json (one level up from dist/)
const outPath = join(__dirname, '..', 'openapi.json')

const spec = generateOpenApiSpec()
const json = JSON.stringify(spec, null, 2)

mkdirSync(dirname(outPath), { recursive: true })
writeFileSync(outPath, json + '\n', 'utf8')

console.log(`openapi.json written to ${outPath}`)
