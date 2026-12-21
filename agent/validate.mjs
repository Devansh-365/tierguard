#!/usr/bin/env node
/**
 * agent/validate.mjs
 *
 * Validates WP12 deliverables:
 *   1. Every skills/<name>/SKILL.md has valid frontmatter with 'name' and 'description'.
 *      The name field must match the directory name.
 *   2. Every JSON manifest in agent/ parses as valid JSON.
 *
 * Run from the repo root:
 *   node agent/validate.mjs
 *
 * Exits 0 on success, 1 on any failure.
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'fs'
import { basename, dirname, join } from 'path'
import { fileURLToPath } from 'url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)
const repoRoot = join(__dirname, '..')

let failures = 0

function fail(msg) {
  console.error(`FAIL  ${msg}`)
  failures++
}

function ok(msg) {
  console.log(`OK    ${msg}`)
}

/**
 * Parse YAML-style frontmatter from the top of a Markdown file.
 * Only handles simple key: value pairs (no nested objects or multi-line values).
 * Returns null if no frontmatter block is found.
 */
function parseFrontmatter(content) {
  const match = content.match(/^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(\r?\n|$)/)
  if (!match) return null
  const fm = {}
  for (const line of match[1].split(/\r?\n/)) {
    const colonIdx = line.indexOf(':')
    if (colonIdx === -1) continue
    const key = line.slice(0, colonIdx).trim()
    const rawValue = line.slice(colonIdx + 1).trim()
    // Strip surrounding quotes (single or double)
    fm[key] = rawValue.replace(/^(["'])([\s\S]*)\1$/, '$2')
  }
  return fm
}

// ---------------------------------------------------------------------------
// 1. Validate SKILL.md files
// ---------------------------------------------------------------------------
const skillsDir = join(repoRoot, 'skills')

if (!existsSync(skillsDir)) {
  fail(`skills/ directory not found at ${skillsDir}`)
} else {
  const entries = readdirSync(skillsDir)
  const skillDirs = entries.filter((entry) => {
    const full = join(skillsDir, entry)
    return statSync(full).isDirectory()
  })

  if (skillDirs.length === 0) {
    fail('skills/ directory contains no skill subdirectories')
  }

  for (const skillName of skillDirs) {
    const skillFile = join(skillsDir, skillName, 'SKILL.md')

    if (!existsSync(skillFile)) {
      fail(`skills/${skillName}/SKILL.md not found`)
      continue
    }

    let content
    try {
      content = readFileSync(skillFile, 'utf-8')
    } catch (err) {
      fail(`skills/${skillName}/SKILL.md could not be read: ${err.message}`)
      continue
    }

    const fm = parseFrontmatter(content)

    if (!fm) {
      fail(`skills/${skillName}/SKILL.md has no frontmatter (expected opening and closing ---)`)
      continue
    }

    if (!fm.name) {
      fail(`skills/${skillName}/SKILL.md frontmatter is missing the 'name' field`)
    } else if (fm.name !== skillName) {
      fail(
        `skills/${skillName}/SKILL.md frontmatter name '${fm.name}' does not match directory name '${skillName}'`,
      )
    }

    if (!fm.description) {
      fail(`skills/${skillName}/SKILL.md frontmatter is missing the 'description' field`)
    } else if (fm.description.length < 1) {
      fail(`skills/${skillName}/SKILL.md description is empty`)
    } else if (fm.description.length > 1024) {
      fail(
        `skills/${skillName}/SKILL.md description is ${fm.description.length} characters (max 1024)`,
      )
    }

    if (failures === 0 || !fm.name || fm.name === skillName) {
      // Only print OK if no failures were logged for this skill
      const nameOk = fm.name === skillName
      const descOk = fm.description && fm.description.length >= 1 && fm.description.length <= 1024
      if (nameOk && descOk) {
        ok(`skills/${skillName}/SKILL.md`)
      }
    }
  }
}

// ---------------------------------------------------------------------------
// 2. Validate JSON manifests
// ---------------------------------------------------------------------------
const manifests = [
  'agent/.claude-plugin/marketplace.json',
  'agent/.claude-plugin/plugin.json',
  'agent/.agents/plugins/marketplace.json',
  'agent/gemini-extension.json',
  'agent/cursor-plugin.json',
]

for (const relPath of manifests) {
  const full = join(repoRoot, relPath)

  if (!existsSync(full)) {
    fail(`${relPath} not found`)
    continue
  }

  let raw
  try {
    raw = readFileSync(full, 'utf-8')
  } catch (err) {
    fail(`${relPath} could not be read: ${err.message}`)
    continue
  }

  try {
    JSON.parse(raw)
    ok(relPath)
  } catch (err) {
    fail(`${relPath} is not valid JSON: ${err.message}`)
  }
}

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------
console.log('')
if (failures === 0) {
  console.log('All checks passed.')
  process.exit(0)
} else {
  console.error(`${failures} check(s) failed.`)
  process.exit(1)
}
