# Agent Plugin Manifests

Plugin manifests for Claude Code, Codex, Cursor, and Gemini CLI. Built in WP12.

This directory bundles the freemium-guard agent skills and MCP server configuration into manifests that coding agents can install. The MCP server always runs locally against your own Postgres instance: `npx @freemium-guard/mcp`.

## Install commands

### Agent Skills (all agents, recommended first step)

```bash
npx skills add freemium-guard/freemium-guard
```

This installs all four skills into any agent that supports the Agent Skills standard (Claude Code, Codex, Cursor, Gemini CLI, GitHub Copilot, Windsurf, and 20+ others). Skills are read by the agent at task time, not at startup.

### Claude Code

```bash
claude plugin marketplace add freemium-guard/freemium-guard
claude plugin install freemium-guard@freemium-guard
```

Then add the MCP server to your Claude Code config:

```json
{
  "mcpServers": {
    "freemium-guard": {
      "command": "npx",
      "args": ["@freemium-guard/mcp"],
      "env": {
        "DATABASE_URL": "your-postgres-url"
      }
    }
  }
}
```

### Codex (OpenAI)

```bash
codex plugin marketplace add freemium-guard/freemium-guard
codex plugin install freemium-guard@freemium-guard
```

### Cursor

Submit the repo to cursor.directory by pasting the GitHub URL at cursor.directory/plugins/new. Then install via the Cursor plugins panel, or add the MCP server directly in Cursor Settings > MCP:

```json
{
  "freemium-guard": {
    "command": "npx",
    "args": ["@freemium-guard/mcp"],
    "env": { "DATABASE_URL": "your-postgres-url" }
  }
}
```

You can also use the Cursor deeplink to install the MCP server directly (replace `DATABASE_URL` with your URL):

```
cursor://anysphere.cursor-deeplink/mcp/install?name=freemium-guard&config=eyJjb21tYW5kIjoibnB4IiwiYXJncyI6WyJAZnJlZW1pdW0tZ3VhcmQvbWNwIl19
```

### Gemini CLI

```bash
gemini extension install github:freemium-guard/freemium-guard/agent
```

The extension reads `gemini-extension.json` and loads `GEMINI.md` as project context. Set `DATABASE_URL` in your environment before running.

### Grok API (remote MCP, no agent install needed)

The Grok API supports remote MCP tools directly. If you have deployed the freemium-guard MCP server with HTTP transport:

```python
tools=[{
    "type": "mcp",
    "server_url": "https://your-host/api/fg/mcp",
    "server_label": "freemium-guard",
    "allowed_tools": ["explain_decision", "list_clusters", "shadow_report"]
}]
```

---

## What is verified vs unverified

This section records which manifest formats were checked against official documentation.

### Verified formats

| Format | Source |
|---|---|
| `skills/*/SKILL.md` frontmatter (`name`, `description`) | agentskills.io official docs and DEV Community spec page |
| `gemini-extension.json` fields (`mcpServers`, `contextFileName`) | Official Gemini CLI extension reference at geminicli.com/docs/extensions/reference/ |
| `.claude-plugin/marketplace.json` fields (`name`, `owner`, `plugins[].name`, `plugins[].source`) | Claude Code docs at code.claude.com/docs/en/plugin-marketplaces |
| `.agents/plugins/marketplace.json` path | Codex docs at developers.openai.com |

### Unverified formats

The following manifests use fields that were inferred from secondary sources or by analogy with verified formats. Run `claude plugin validate` after install and check for field errors.

| File | What is unverified |
|---|---|
| `.claude-plugin/plugin.json` | The `skills` and `mcpServers` field names within plugin.json. The Claude Code plugin.json schema was not fetched from official docs. The `source: "."` reference in marketplace.json may need adjustment depending on the actual publish path. |
| `.agents/plugins/marketplace.json` | The `skills` and `mcpServers` fields inside the plugin entry. The Codex plugin.json schema was not verified against official OpenAI developer docs. |
| `cursor-plugin.json` | The entire file format. The "Open Plugins" or "Agent Plugins" standard that Cursor 2.5 uses was not independently verified. The home URL and field spec for this standard were not found in research. Submit the repo to cursor.directory for the actual review. |
| `gemini-extension.json` (`name`, `version`, `description`) | These extra fields are common in extension manifests but not explicitly listed in the Gemini CLI reference page fetched. The `mcpServers` and `contextFileName` fields are confirmed. |

### Agents not covered here

The following agents were investigated but their plugin or skills formats could not be verified against official documentation. Do not publish manifests for them until the format is confirmed.

| Agent | Status | Notes |
|---|---|---|
| **Grok Build** (xAI terminal coding agent) | Unverified | Reportedly supports SKILL.md format and can import Claude Code MCP config. All sources are secondary blogs. Official xAI docs for Grok Build were not fetched. |
| **Windsurf** | Unverified | Skills support is listed on skills.sh but the plugin format was not researched. |
| **Zed** | Unverified | Appears on the agentskills.io showcase but its plugin or extension format was not researched. |
| **Amp** | Unverified | Listed on skills.sh. Format not researched. |
| **Goose** | Unverified | Listed on skills.sh. Format not researched. |

The Agent Skills standard (SKILL.md) is likely the fastest path to coverage for all of these, since it is a cross-agent open standard. Install via `npx skills add freemium-guard/freemium-guard` should work for any agent that supports the standard.

---

## Validating manifests

```bash
node agent/validate.mjs
```

Checks all SKILL.md files for valid frontmatter and all JSON manifests for valid JSON. Exits 0 on success.
