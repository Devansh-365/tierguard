# Agent plugin manifests

Install files for Claude Code, Codex, Cursor, and Gemini CLI. Each one ships the four skills in `skills/`, the freemium-guard MCP server, or both.

The MCP server is the `freemium-guard-mcp` bin from `packages/mcp`. Every config here starts it the same way:

```bash
npx -y --package=@freemium-guard/mcp freemium-guard-mcp --scopes read
```

It needs `DATABASE_URL` (or `--database-url`). `--scopes` defaults to `read`. Add `write:policy`, `write:appeals`, or `write:credits` to unlock write tools, for example `--scopes read,write:credits`. Write tools still ask a human to confirm.

`@freemium-guard/mcp` is not on npm yet. Until it is, build it (`pnpm -F @freemium-guard/mcp build`) and swap the command for `node /path/to/freemium-guard/packages/mcp/dist/bin.js --scopes read`.

## Why the manifests live in `agent/`

Every tool below expects its marketplace file at the repo root and loads skills from a `skills/` folder next to the plugin manifest. Paths with `..` are rejected. So the marketplace files here point back at the whole repo as the plugin, and the repo root `skills/` folder is picked up by default. The catch: `owner/repo` shortcuts look for the marketplace file at the repo root, so for now you add these marketplaces from a local clone. Moving `.claude-plugin/` and `.agents/` from `agent/` to the repo root would make `claude plugin marketplace add freemium-guard/freemium-guard` and `codex plugin marketplace add freemium-guard/freemium-guard` work directly.

## Install

### Claude Code

```bash
git clone https://github.com/freemium-guard/freemium-guard
claude plugin marketplace add ./freemium-guard/agent
claude plugin install freemium-guard@freemium-guard --config database_url=postgres://...
```

The marketplace entry has no separate `plugin.json`, so the entry acts as the manifest. It pulls the plugin from GitHub, loads the four skills from `skills/`, and starts the MCP server with `DATABASE_URL` set from the `database_url` option. Claude Code stores that option in its credential store because it is marked sensitive. If you skip `--config`, run `/plugin configure freemium-guard@freemium-guard` later.

Tested with Claude Code 2.1.354: `claude plugin validate --strict ./agent` passes, and a local install lists 4 skills and 1 MCP server.

### Codex

```bash
git clone https://github.com/freemium-guard/freemium-guard
codex plugin marketplace add ./freemium-guard/agent
codex plugin add freemium-guard@freemium-guard
```

This installs the skills. Codex plugins read MCP servers from an `mcp.json` at the plugin root, and the repo has none yet, so add the server yourself:

```bash
codex mcp add freemium-guard --env DATABASE_URL=postgres://... -- npx -y --package=@freemium-guard/mcp freemium-guard-mcp --scopes read
```

Codex also reads the root `AGENTS.md` on its own.

Tested with codex-cli 0.162.1: a marketplace added from a local folder installed a plugin from a `url` source and copied `skills/` into the plugin cache.

### Cursor

Cursor has a plugin format (`.cursor-plugin/plugin.json` at the plugin root, `.cursor-plugin/marketplace.json` at the repo root), and plugins reach users through review at cursor.com/marketplace/publish. Marketplace sources there are plain folder paths, so a plugin in `agent/` cannot reach `skills/`. The old `cursor-plugin.json` was not a file Cursor reads, so it is gone. Use these instead:

1. MCP server: copy `agent/cursor/mcp.json` to `.cursor/mcp.json` in your project, or merge it into `~/.cursor/mcp.json`. It reads `DATABASE_URL` from your environment through `${env:DATABASE_URL}`.
2. One-click MCP install link with the same config:

   ```
   cursor://anysphere.cursor-deeplink/mcp/install?name=freemium-guard&config=eyJ0eXBlIjoic3RkaW8iLCJjb21tYW5kIjoibnB4IiwiYXJncyI6WyIteSIsIi0tcGFja2FnZT1AZnJlZW1pdW0tZ3VhcmQvbWNwIiwiZnJlZW1pdW0tZ3VhcmQtbWNwIiwiLS1zY29wZXMiLCJyZWFkIl0sImVudiI6eyJEQVRBQkFTRV9VUkwiOiIke2VudjpEQVRBQkFTRV9VUkx9In19
   ```

3. Skills: copy the folders in `skills/` into `.cursor/skills/` or `.agents/skills/` in your project.
4. Rules: Cursor reads `AGENTS.md` at the project root, so no extra rule file is needed.

To publish a real Cursor plugin later, add `.cursor-plugin/plugin.json` (only `name` is required) and an `mcp.json` at the repo root.

### Gemini CLI

```bash
git clone https://github.com/freemium-guard/freemium-guard
gemini extensions install ./freemium-guard/agent
```

`gemini extensions install` takes a GitHub URL or a local path and reads `gemini-extension.json` from the top of what it gets. It has no option for a subfolder, so install from the local path. The extension loads `GEMINI.md` as context and starts the MCP server. Extensions do not inherit your whole shell environment, so `DATABASE_URL` is declared as a sensitive setting. Gemini asks for it at install and keeps it in the system keychain.

Skills are not bundled, since Gemini only loads extension skills from a `skills/` folder inside the extension. Install them with `npx skills add freemium-guard/freemium-guard`.

Google replaced Gemini CLI with Antigravity CLI on June 18, 2026 for unpaid and Google One users. The Gemini docs don't say whether Antigravity loads Gemini extensions.

### Any agent that reads Agent Skills

```bash
npx skills add freemium-guard/freemium-guard
```

## Sources checked (December 2026)

| Target | Docs |
|---|---|
| Claude Code plugin manifest | https://code.claude.com/docs/en/plugins-reference |
| Claude Code marketplaces | https://code.claude.com/docs/en/plugin-marketplaces and https://code.claude.com/docs/en/plugins/marketplace-reference |
| Agent Skills `SKILL.md` | https://agentskills.io/specification |
| Codex plugins and marketplaces | https://developers.openai.com/codex/plugins/build |
| Codex skills | https://learn.chatgpt.com/docs/build-skills |
| Codex `AGENTS.md` | https://learn.chatgpt.com/docs/agent-configuration/agents-md |
| Gemini CLI extensions | https://geminicli.com/docs/extensions/reference/ |
| Cursor MCP | https://cursor.com/docs/context/mcp (now redirects to docs.grok.com/build/agents-window/mcp) |
| Cursor plugins | https://docs.grok.com/build/agents-window/plugins and https://docs.grok.com/build/agents-window/reference/plugins |
| Cursor rules and skills | https://docs.grok.com/build/agents-window/rules and https://docs.grok.com/build/agents-window/skills |

Not covered: Grok Build's own terminal agent, Windsurf, Zed, Amp, and Goose. Most of them read `SKILL.md`, so `npx skills add` is the way in until their plugin formats are checked.

## Validate

```bash
node agent/validate.mjs
claude plugin validate --strict ./agent
```

`validate.mjs` checks `SKILL.md` frontmatter against the Agent Skills rules, each manifest against the fields its tool documents, and that every MCP config runs the `freemium-guard-mcp` bin from `@freemium-guard/mcp`.
