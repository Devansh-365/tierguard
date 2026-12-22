#!/usr/bin/env node
/**
 * agent/validate.mjs
 *
 * Checks the agent distribution files against the schemas each tool documents
 * (sources are listed in agent/README.md):
 *   1. skills/<name>/SKILL.md frontmatter follows the Agent Skills spec.
 *   2. .claude-plugin/marketplace.json follows the Claude Code marketplace schema.
 *   3. .agents/plugins/marketplace.json follows the Codex marketplace schema, and the
 *      root mcp.json follows the Agent Plugins MCP schema that Codex plugins read.
 *   4. agent/gemini-extension.json follows the Gemini CLI extension schema.
 *   5. agent/cursor/mcp.json follows the Cursor mcp.json format.
 *   6. Every MCP config launches the freemium-guard-mcp bin from packages/mcp.
 *
 * Run from anywhere:
 *   node agent/validate.mjs
 *
 * Exits 0 on success, 1 on any failure. For Claude Code, also run
 * `claude plugin validate --strict .`, which is the authoritative check.
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const agentDir = dirname(fileURLToPath(import.meta.url))
const repoRoot = join(agentDir, '..')

let failures = 0
let warnings = 0

function fail(msg) {
  console.error(`FAIL  ${msg}`)
  failures++
}

function warn(msg) {
  console.warn(`WARN  ${msg}`)
  warnings++
}

function ok(msg) {
  console.log(`OK    ${msg}`)
}

const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v)
const isStringArray = (v) => Array.isArray(v) && v.every((x) => typeof x === 'string')

function readJson(relPath) {
  const full = join(repoRoot, relPath)
  if (!existsSync(full)) {
    fail(`${relPath} not found`)
    return null
  }
  try {
    return JSON.parse(readFileSync(full, 'utf-8'))
  } catch (err) {
    fail(`${relPath} is not valid JSON: ${err.message}`)
    return null
  }
}

/** Runs a check group and prints OK only if it added no failures. */
function group(label, fn) {
  const before = failures
  fn()
  if (failures === before) ok(label)
}

function unknownKeys(label, obj, allowed) {
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) warn(`${label}: unknown field '${key}'`)
  }
}

// ---------------------------------------------------------------------------
// MCP launch command, derived from packages/mcp/package.json
// ---------------------------------------------------------------------------
const mcpPkg = readJson('packages/mcp/package.json')
const mcpPackageName = mcpPkg?.name
const mcpBins = mcpPkg && isObject(mcpPkg.bin) ? Object.keys(mcpPkg.bin) : []
const VALID_SCOPES = ['read', 'write:appeals', 'write:policy', 'write:credits']

/**
 * Checks a stdio server entry runs `npx -y --package=<pkg> <bin> [--scopes ...]`.
 */
function checkMcpLaunch(label, server) {
  if (server.command !== 'npx') {
    fail(`${label}: command must be 'npx', got '${server.command}'`)
    return
  }
  const args = server.args
  if (!isStringArray(args)) {
    fail(`${label}: args must be an array of strings`)
    return
  }
  if (!args.includes('-y'))
    fail(`${label}: args must include -y so npx never waits for a prompt on stdio`)
  if (!args.includes(`--package=${mcpPackageName}`)) {
    fail(`${label}: args must include --package=${mcpPackageName}`)
  }
  if (!args.some((a) => mcpBins.includes(a))) {
    fail(`${label}: args must name the bin (${mcpBins.join(', ') || 'none found'})`)
  }
  const scopesIdx = args.indexOf('--scopes')
  if (scopesIdx !== -1) {
    const scopes = (args[scopesIdx + 1] ?? '').split(',').filter(Boolean)
    for (const s of scopes) {
      if (!VALID_SCOPES.includes(s))
        fail(`${label}: unknown scope '${s}' (valid: ${VALID_SCOPES.join(', ')})`)
    }
  }
}

/** Returns every ${...} placeholder in the string values of an object. */
function placeholders(value) {
  const found = []
  const walk = (v) => {
    if (typeof v === 'string') for (const m of v.matchAll(/\$\{([^}]*)\}/g)) found.push(m[1])
    else if (Array.isArray(v)) v.forEach(walk)
    else if (isObject(v)) Object.values(v).forEach(walk)
  }
  walk(value)
  return found
}

// ---------------------------------------------------------------------------
// 1. SKILL.md files (https://agentskills.io/specification)
// ---------------------------------------------------------------------------
const SKILL_NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const SKILL_FIELDS = [
  'name',
  'description',
  'license',
  'compatibility',
  'metadata',
  'allowed-tools',
]

/**
 * Parses YAML-style frontmatter. Handles `key: value` lines and indented
 * children (stored as an object for keys like `metadata`).
 */
function parseFrontmatter(content) {
  const match = content.match(/^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(\r?\n|$)/)
  if (!match) return null
  const fm = {}
  let parent = null
  for (const line of match[1].split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith('#')) continue
    const indented = /^\s+/.test(line)
    const colonIdx = line.indexOf(':')
    if (colonIdx === -1) continue
    const key = line.slice(0, colonIdx).trim()
    const value = line
      .slice(colonIdx + 1)
      .trim()
      .replace(/^(["'])([\s\S]*)\1$/, '$2')
    if (indented && parent) {
      fm[parent][key] = value
    } else if (value === '') {
      fm[key] = {}
      parent = key
    } else {
      fm[key] = value
      parent = null
    }
  }
  return fm
}

const skillsDir = join(repoRoot, 'skills')
if (!existsSync(skillsDir)) {
  fail('skills/ directory not found')
} else {
  const skillDirs = readdirSync(skillsDir).filter((e) => statSync(join(skillsDir, e)).isDirectory())
  if (skillDirs.length === 0) fail('skills/ contains no skill folders')

  for (const dir of skillDirs) {
    const rel = `skills/${dir}/SKILL.md`
    group(rel, () => {
      const file = join(skillsDir, dir, 'SKILL.md')
      if (!existsSync(file)) return fail(`${rel} not found`)
      const fm = parseFrontmatter(readFileSync(file, 'utf-8'))
      if (!fm) return fail(`${rel} has no frontmatter block`)

      const { name, description, compatibility } = fm
      if (typeof name !== 'string' || !name) fail(`${rel}: missing 'name'`)
      else {
        if (name.length > 64) fail(`${rel}: name is longer than 64 characters`)
        if (!SKILL_NAME_RE.test(name)) {
          fail(
            `${rel}: name '${name}' must be lowercase letters, digits, and single hyphens, not starting or ending with a hyphen`,
          )
        }
        if (name !== dir) fail(`${rel}: name '${name}' must match the folder name '${dir}'`)
      }

      if (typeof description !== 'string' || !description) fail(`${rel}: missing 'description'`)
      else if (description.length > 1024)
        fail(`${rel}: description is ${description.length} characters (max 1024)`)

      if (
        compatibility !== undefined &&
        (typeof compatibility !== 'string' || compatibility.length > 500)
      ) {
        fail(`${rel}: compatibility must be a string of 1 to 500 characters`)
      }
      if (fm.metadata !== undefined && !isObject(fm.metadata))
        fail(`${rel}: metadata must be a key-value map`)
      unknownKeys(rel, fm, SKILL_FIELDS)
    })
  }
}

// ---------------------------------------------------------------------------
// 2. Claude Code marketplace (code.claude.com/docs/en/plugins/marketplace-reference)
// ---------------------------------------------------------------------------
const CLAUDE_MARKETPLACE_FIELDS = [
  '$schema',
  'name',
  'owner',
  'plugins',
  'description',
  'version',
  'metadata',
  'forceRemoveDeletedPlugins',
  'allowCrossMarketplaceDependenciesOn',
]
const CLAUDE_SOURCE_TYPES = ['github', 'url', 'git-subdir', 'npm', 'archive', 'command']
const USER_CONFIG_FIELDS = [
  'type',
  'title',
  'description',
  'required',
  'default',
  'options',
  'multiple',
  'sensitive',
  'min',
  'max',
]
const USER_CONFIG_TYPES = ['string', 'number', 'boolean', 'directory', 'file']

group('.claude-plugin/marketplace.json', () => {
  const rel = '.claude-plugin/marketplace.json'
  const m = readJson(rel)
  if (!m) return

  if (
    typeof m.name !== 'string' ||
    !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(m.name) ||
    m.name.includes('..')
  ) {
    fail(`${rel}: name must be letters, digits, '.', '_', '-', starting with a letter or digit`)
  }
  if (!isObject(m.owner) || typeof m.owner.name !== 'string' || !m.owner.name) {
    fail(`${rel}: owner must be an object with a non-empty 'name'`)
  }
  if (!m.description) warn(`${rel}: description is missing`)
  unknownKeys(rel, m, CLAUDE_MARKETPLACE_FIELDS)

  if (!Array.isArray(m.plugins) || m.plugins.length === 0)
    return fail(`${rel}: plugins must be a non-empty array`)

  m.plugins.forEach((p, i) => {
    const pl = `${rel} plugins[${i}]`
    if (typeof p.name !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(p.name))
      fail(`${pl}: name must be kebab-case`)

    const src = p.source
    if (typeof src === 'string') {
      if (src !== '.' && !src.startsWith('./'))
        fail(`${pl}: a relative source must start with './'`)
      if (src.includes('..')) fail(`${pl}: source must not contain '..'`)
    } else if (isObject(src)) {
      if (!CLAUDE_SOURCE_TYPES.includes(src.source)) {
        fail(`${pl}: source.source must be one of ${CLAUDE_SOURCE_TYPES.join(', ')}`)
      }
      if (src.source === 'github' && !/^[^/\s]+\/[^/\s]+$/.test(src.repo ?? '')) {
        fail(`${pl}: github source needs repo in owner/repo form`)
      }
      if ((src.source === 'url' || src.source === 'git-subdir') && !src.url)
        fail(`${pl}: ${src.source} source needs url`)
      if (src.source === 'git-subdir' && !src.path) fail(`${pl}: git-subdir source needs path`)
    } else {
      fail(`${pl}: source is required`)
    }

    // userConfig options are strict objects.
    const declared = new Set()
    if (p.userConfig !== undefined) {
      if (!isObject(p.userConfig)) fail(`${pl}: userConfig must be an object`)
      else {
        for (const [key, opt] of Object.entries(p.userConfig)) {
          declared.add(key)
          const ol = `${pl} userConfig.${key}`
          if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key))
            fail(`${ol}: key must be letters, digits, underscores, not starting with a digit`)
          if (!isObject(opt)) {
            fail(`${ol}: must be an object`)
            continue
          }
          for (const k of Object.keys(opt))
            if (!USER_CONFIG_FIELDS.includes(k)) fail(`${ol}: unknown key '${k}' (strict object)`)
          if (!USER_CONFIG_TYPES.includes(opt.type))
            fail(`${ol}: type must be one of ${USER_CONFIG_TYPES.join(', ')}`)
          if (!opt.title) fail(`${ol}: title is required`)
          if (!opt.description) fail(`${ol}: description is required`)
        }
      }
    }

    if (p.mcpServers !== undefined) {
      if (!isObject(p.mcpServers)) fail(`${pl}: expected inline mcpServers map`)
      else {
        for (const [name, server] of Object.entries(p.mcpServers)) {
          const sl = `${pl} mcpServers.${name}`
          if ('description' in server) fail(`${sl}: 'description' is not an MCP server field`)
          checkMcpLaunch(sl, server)
          if (server.env?.DATABASE_URL === undefined) fail(`${sl}: env.DATABASE_URL must be set`)
          for (const ph of placeholders(server)) {
            const m2 = ph.match(/^user_config\.(.+)$/)
            if (m2 && !declared.has(m2[1]))
              fail(`${sl}: \${${ph}} refers to an undeclared userConfig option`)
          }
        }
      }
    }
  })

  // Leftovers from when the marketplaces lived in agent/.
  for (const old of ['agent/.claude-plugin', 'agent/.agents']) {
    if (existsSync(join(repoRoot, old)))
      fail(`${old} should not exist: marketplaces live at the repo root`)
  }
})

// ---------------------------------------------------------------------------
// 3. Codex marketplace (developers.openai.com/codex/plugins/build)
// ---------------------------------------------------------------------------
const CODEX_SOURCE_TYPES = ['local', 'url', 'git-subdir', 'npm']
const CODEX_INSTALL_POLICIES = ['AVAILABLE', 'INSTALLED_BY_DEFAULT', 'NOT_AVAILABLE']

group('.agents/plugins/marketplace.json', () => {
  const rel = '.agents/plugins/marketplace.json'
  const m = readJson(rel)
  if (!m) return

  if (typeof m.name !== 'string' || !m.name) fail(`${rel}: name is required`)
  if (!isObject(m.interface) || !m.interface.displayName)
    fail(`${rel}: interface.displayName is required`)
  unknownKeys(rel, m, ['name', 'interface', 'plugins'])
  if (!Array.isArray(m.plugins) || m.plugins.length === 0)
    return fail(`${rel}: plugins must be a non-empty array`)

  m.plugins.forEach((p, i) => {
    const pl = `${rel} plugins[${i}]`
    if (typeof p.name !== 'string' || !p.name) fail(`${pl}: name is required`)
    unknownKeys(pl, p, ['name', 'source', 'policy', 'category'])

    const src = p.source
    if (!isObject(src) || !CODEX_SOURCE_TYPES.includes(src.source)) {
      fail(`${pl}: source must be an object with source one of ${CODEX_SOURCE_TYPES.join(', ')}`)
    } else {
      if (src.source === 'local') {
        if (!src.path?.startsWith('./') || src.path.includes('..'))
          fail(`${pl}: local path must start with './' and stay inside the marketplace root`)
      }
      if ((src.source === 'url' || src.source === 'git-subdir') && !src.url)
        fail(`${pl}: ${src.source} source needs url`)
      if (src.source === 'git-subdir' && !src.path) fail(`${pl}: git-subdir source needs path`)
      if (src.source === 'npm' && !src.package) fail(`${pl}: npm source needs package`)
    }

    if (!isObject(p.policy) || !CODEX_INSTALL_POLICIES.includes(p.policy.installation)) {
      fail(`${pl}: policy.installation must be one of ${CODEX_INSTALL_POLICIES.join(', ')}`)
    }
    if (typeof p.category !== 'string' || !p.category) fail(`${pl}: category is required`)
  })
})

const AGENT_PLUGINS_MCP_SCHEMA = 'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json'

group('mcp.json', () => {
  const rel = 'mcp.json'
  const m = readJson(rel)
  if (!m) return
  if (m.$schema !== AGENT_PLUGINS_MCP_SCHEMA)
    fail(`${rel}: $schema must be ${AGENT_PLUGINS_MCP_SCHEMA}`)
  for (const key of Object.keys(m)) {
    if (!['$schema', 'mcpServers'].includes(key)) fail(`${rel}: unknown top-level field '${key}'`)
  }
  if (!isObject(m.mcpServers)) return fail(`${rel}: mcpServers must be an object`)
  for (const [name, server] of Object.entries(m.mcpServers)) {
    const sl = `${rel} mcpServers.${name}`
    if (server.type !== 'stdio') fail(`${sl}: type must be 'stdio'`)
    for (const key of Object.keys(server)) {
      if (!['type', 'command', 'args', 'env', 'cwd'].includes(key))
        fail(`${sl}: unknown field '${key}'`)
    }
    checkMcpLaunch(sl, server)
  }
})

// ---------------------------------------------------------------------------
// 4. Gemini CLI extension (geminicli.com/docs/extensions/reference/)
// ---------------------------------------------------------------------------
const GEMINI_FIELDS = [
  'name',
  'version',
  'description',
  'migratedTo',
  'mcpServers',
  'contextFileName',
  'excludeTools',
  'plan',
  'settings',
  'themes',
]
const GEMINI_VARS = ['extensionPath', 'workspacePath', '/']

group('agent/gemini-extension.json', () => {
  const rel = 'agent/gemini-extension.json'
  const m = readJson(rel)
  if (!m) return

  if (typeof m.name !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(m.name)) {
    fail(`${rel}: name must be lowercase letters or digits with dashes`)
  }
  unknownKeys(rel, m, GEMINI_FIELDS)

  if (m.contextFileName !== undefined && !existsSync(join(agentDir, m.contextFileName))) {
    fail(`${rel}: contextFileName '${m.contextFileName}' does not exist in agent/`)
  }

  const envVars = new Set()
  if (m.settings !== undefined) {
    if (!Array.isArray(m.settings)) fail(`${rel}: settings must be an array`)
    else {
      m.settings.forEach((s, i) => {
        for (const k of ['name', 'description', 'envVar']) {
          if (typeof s[k] !== 'string' || !s[k]) fail(`${rel} settings[${i}]: '${k}' is required`)
        }
        envVars.add(s.envVar)
      })
    }
  }

  if (!isObject(m.mcpServers)) return fail(`${rel}: mcpServers must be an object`)
  for (const [name, server] of Object.entries(m.mcpServers)) {
    const sl = `${rel} mcpServers.${name}`
    if ('trust' in server) fail(`${sl}: 'trust' is not allowed in extensions`)
    checkMcpLaunch(sl, server)
    for (const ph of placeholders(server)) {
      if (!GEMINI_VARS.includes(ph))
        fail(
          `${sl}: \${${ph}} is not a documented extension variable; declare env vars through settings`,
        )
    }
  }
  // Extensions don't inherit the full shell env, so DATABASE_URL must come from settings.
  if (!envVars.has('DATABASE_URL')) fail(`${rel}: settings must declare envVar DATABASE_URL`)
})

// ---------------------------------------------------------------------------
// 5. Cursor mcp.json (cursor.com/docs/context/mcp)
// ---------------------------------------------------------------------------
const CURSOR_VAR_RE =
  /^(env:[A-Za-z_][A-Za-z0-9_]*|userHome|workspaceFolder|workspaceFolderBasename|pathSeparator|\/)$/

group('agent/cursor/mcp.json', () => {
  const rel = 'agent/cursor/mcp.json'
  const m = readJson(rel)
  if (!m) return
  if (!isObject(m.mcpServers)) return fail(`${rel}: mcpServers must be an object`)

  for (const [name, server] of Object.entries(m.mcpServers)) {
    const sl = `${rel} mcpServers.${name}`
    if (server.type !== 'stdio') fail(`${sl}: type must be 'stdio'`)
    unknownKeys(sl, server, ['type', 'command', 'args', 'env', 'envFile'])
    checkMcpLaunch(sl, server)
    if (server.env?.DATABASE_URL === undefined) fail(`${sl}: env.DATABASE_URL must be set`)
    for (const ph of placeholders(server)) {
      if (!CURSOR_VAR_RE.test(ph))
        fail(`${sl}: \${${ph}} is not a Cursor variable (use \${env:NAME})`)
    }
  }

  if (existsSync(join(agentDir, 'cursor-plugin.json'))) {
    fail(
      'agent/cursor-plugin.json is not a file Cursor reads; Cursor plugins use .cursor-plugin/plugin.json',
    )
  }
})

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------
console.log('')
if (failures === 0) {
  console.log(`All checks passed${warnings ? ` with ${warnings} warning(s)` : ''}.`)
  process.exit(0)
} else {
  console.error(`${failures} check(s) failed.`)
  process.exit(1)
}
