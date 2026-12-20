# OpenCode Antigravity CLI Plugin

[![npm version](https://img.shields.io/npm/v/@anthonyhaussman/opencode-agy-auth)](https://www.npmjs.com/package/@anthonyhaussman/opencode-agy-auth)
[![npm downloads](https://img.shields.io/npm/dw/@anthonyhaussman/opencode-agy-auth)](https://www.npmjs.com/package/@anthonyhaussman/opencode-agy-auth)
[![CI](https://github.com/anthonyhaussman/opencode-agy-auth/actions/workflows/ci.yml/badge.svg)](https://github.com/anthonyhaussman/opencode-agy-auth/actions/workflows/ci.yml)
[![License](https://img.shields.io/github/license/anthonyhaussman/opencode-agy-auth)](https://github.com/anthonyhaussman/opencode-agy-auth/blob/main/LICENSE)
[![GitHub stars](https://img.shields.io/github/stars/anthonyhaussman/opencode-agy-auth?style=social)](https://github.com/anthonyhaussman/opencode-agy-auth)

An [OpenCode](https://opencode.ai/) plugin for the Antigravity CLI (`agy`). It ships one provider, **`google-agy-acp`**, which drives your local `agy` binary over the Agent Client Protocol (`agy acp`).

## Installation

1. **Install the plugin**:
   Run the OpenCode CLI to install the package and add it to your global configuration:
   ```bash
   opencode plugin add @anthonyhaussman/opencode-agy-auth
   ```
   A bare package name stays on the installed version until you run `opencode plugin update`. To enable automatic updates on startup and every 24 hours, install `@anthonyhaussman/opencode-agy-auth@latest` instead.

   Verify that `google-agy` appears in `opencode plugin list`. If an older cached version or a previously removed provider persists, run `opencode service restart`.

   To configure the plugin manually instead of using the CLI, add it to `opencode.json` in your project or to `~/.config/opencode/opencode.json`:
   ```json
   {
     "$schema": "https://opencode.ai/config.json",
     "plugins": ["@anthonyhaussman/opencode-agy-auth"]
   }
   ```

2. **Verify the `agy` CLI**:
   Run `agy --version` and confirm version `1.5.10` or newer. If `agy` is not on your `PATH`, configure `OPENCODE_AGY_PATH` on OpenCode's background service:
   ```bash
   opencode service set env OPENCODE_AGY_PATH /path/to/agy
   ```
   When running without the shared background service, pass `OPENCODE_AGY_PATH=/path/to/agy` directly with `opencode --standalone`.

3. **Connect the provider**:
   From the CLI, run:
   ```bash
   opencode auth login google-agy-acp
   ```
   You can also run `opencode auth login` without arguments and select **Antigravity CLI (ACP)**, or run `/connect` in the OpenCode TUI and select **Antigravity CLI (ACP)**. Next, pick an authentication method (see [Authentication](#authentication)).

4. **Choose a model**:
   Run `/models` in the TUI and select a model under **Antigravity CLI (ACP)**. From the CLI, run `opencode models` to list available `google-agy-acp/<model>` IDs, then pass one with `opencode run --model google-agy-acp/<model>` or set `"model"` in `opencode.json`.

## Requirements

- OpenCode >= 2.4.0, required by `google-agy-acp` (this package supports the v2 plugin API only; older OpenCode versions cannot load the provider).
- agy >= 1.5.10 for `google-agy-acp`. The binary is `agy` on your `PATH`, or the path in `OPENCODE_AGY_PATH`.

## google-agy-acp provider

The provider starts `agy acp --agent opencode` (one process per OpenCode session, no shell) and exposes agy's models in OpenCode. OpenCode keeps ownership of tools: they are presented to agy through a local MCP bridge (127.0.0.1, random port, per-process bearer token) served by an agy plugin named `opencode-bridge`, so file edits and commands still run inside OpenCode with OpenCode's permission prompts. Model ids carry the thinking level (for example `gemini-4-neon-low`), so models have no variants. The model list comes from `agy models` shortly after startup and refreshes when agy reports a different list at session start. If `agy models` fails later, the provider keeps the last list that worked for the current account; if agy is missing, too old, or has never answered for that account, the provider lists no models.

Attachments: images, audio, video and PDF files are sent to agy inline. agy advertises which of them it accepts at startup; an attachment agy does not accept, a URL attachment or another file type is replaced by a short text note. agy rejects malformed or oversized media; the provider reports this as an error and does not retry.

Session forks and compaction: on agy >= 1.5.26, compaction, `ctx.session.generate`, and tip-forked OpenCode sessions use `session/fork` to inherit agy's structured history without checkpoint truncation (falling back to checkpoint replay on older agy versions or mid-conversation forks). Provider cache warming defaults to off (`settings.cache.warming = false`) because agy assigns each forked session a new Conversation ID that cannot warm the parent's prompt cache; explicit provider settings in OpenCode config still override this default.

### Authentication

Pick a method when connecting the `google-agy-acp` provider:

- **Gemini API key** (recommended): stored by OpenCode, passed to agy as `GEMINI_API_KEY` in the child environment.
- **Vertex AI / Agent Platform** (recommended): uses your Application Default Credentials. Nothing is stored by OpenCode.
- **Google login (personal or Gemini Enterprise / Workspace)**: sign in with `agy login` (or `agy` on older versions) in a terminal, then confirm the external method in OpenCode. The plugin never reads, refreshes or forwards agy's OAuth tokens and never reads the OS keyring.

### What this provider changes on your machine

- **Global agy plugin.** On first use the provider runs `agy plugin install` and adds the `opencode-bridge` plugin to agy's global plugins in `~/.gemini/config/plugins/`. A one-time notice is shown. Remove it at any time with `agy plugin uninstall opencode-bridge`. The plugin never edits `~/.gemini/config/*` by hand.
- **File reads go through OpenCode.** agy's built-in `read_file` is disabled. The model reads files with the OpenCode `read` tool, so OpenCode permission rules (`permission.read`, `external_directory`) apply, including `ask` prompts for patterns such as `*.env`. Other agy built-ins (`write_file`, `run_command` and so on) are rejected. The `opencode-bridge` agy plugin is installed once per user and shared, so run the same version of this plugin in every OpenCode instance (including a background `opencode serve`): an older version reinstalls its own agy plugin, which still exposes `read_file`.
- **Shared schema cache.** agy caches tool schemas in `~/.gemini/antigravity-cli/mcp/opencode-bridge_bridge/`, shared by all sessions. Concurrent sessions with different tool sets can see each other's schemas; calls to a tool the session does not have are rejected by the bridge.
- **Other MCP servers are blocked.** MCP servers from other agy plugins are blocked by permission rejection.
- **Long tool runs.** agy times MCP calls out at 180 s. OpenCode tools that run longer than 170 s return "still running" to agy, and the result is delivered with the next message. To hand control back sooner, set `toolTimeout` (ms) on the provider (see [Tool timeout](#tool-timeout)).
- **Process lifetime.** The plugin setup returns a cleanup disposer that terminates active agy child processes when the plugin unloads. Idle processes also exit after 5 minutes or when OpenCode exits.

### Environment variables

- `OPENCODE_AGY_PATH`: path to the agy binary (default: `agy` on `PATH`).
- `AGY_ACP_DEBUG=1`: write a debug log of each agy child process (spawn, ACP JSON-RPC traffic, stderr, exit). The bridge token and the Gemini API key are redacted; prompts and tool output are logged as-is. Off by default.
- `AGY_ACP_DEBUG_FILE`: debug log path (default: `$XDG_DATA_HOME/opencode/agy-acp/debug.log`, or `~/.local/share/opencode/agy-acp/debug.log`). Created with mode 0600.
- `OPENCODE_AGY_TOOL_TIMEOUT_MS`: fallback for the `toolTimeout` provider option below.

### Tool timeout

The provider option `toolTimeout` sets how long (in ms) an OpenCode tool call may run before the bridge answers agy with "still running" (default 170000):

```jsonc
// opencode.json
{
  "providers": {
    "google-agy-acp": { "request": { "body": { "toolTimeout": 120000 } } }
  }
}
```

The v1 form `"provider": { "google-agy-acp": { "options": { "toolTimeout": 120000 } } }` works too. The option wins over `OPENCODE_AGY_TOOL_TIMEOUT_MS`. Values are clamped to 1-170 s: agy's 180 s MCP limit is fixed and has no config key, so the timeout can only be lowered. Invalid values are ignored.

### Quota

[`@slkiser/opencode-quota`](https://github.com/slkiser/opencode-quota) ([v6.4.0](https://github.com/slkiser/opencode-quota/releases/tag/v6.4.0) and newer) ships a built-in `google-agy-acp` provider (see its [Google AGY (ACP) setup guide](https://github.com/slkiser/opencode-quota/blob/main/docs/readme/providers.md#google-agy-acp)). Install it with:

```bash
opencode plugin add @slkiser/opencode-quota
```

If you configure `"plugins"` manually in `opencode.json`, list `@anthonyhaussman/opencode-agy-auth` before `@slkiser/opencode-quota`.

Once you connect `google-agy-acp` with **Google login** (`agy login`), `opencode-quota` detects the provider automatically and displays the weekly and five-hour windows for each model family. It reads quota with `agy usage --json` and falls back to `agy -p /usage --output-format json` on agy 1.5.10-1.5.21. If `agy` is not on `PATH`, `opencode-quota` also reads `OPENCODE_AGY_PATH` (an absolute executable path outside the project). Reported limits belong to the signed-in `agy` CLI account, which can differ from a Gemini API key or Vertex AI account. You can also run `agy usage` (or `/usage` inside `agy`) directly.

## Migrating from the `google-agy` provider

The direct Code Assist provider `google-agy`, its `agy_quota` and `agy_quota_summary` tools and the `/agyquota` and `/agyquotasummary` commands were removed. To migrate:

- Switch your models from `google-agy/<model>` to `google-agy-acp/<model>`.
- Delete any `provider.google-agy` block (for example `options.projectId`) from `opencode.json`. `OPENCODE_AGY_PROJECT_ID`, `OPENCODE_AGY_AUTH_PROXY`, `OPENCODE_AGY_ENDPOINT` and `OPENCODE_AGY_VERBOSE_LOGS` are no longer read.
- The `google-agy` entry in `~/.local/share/opencode/auth.json` is no longer used and can be deleted.
- The `antigravity-turn-states.json` file under `~/.config/opencode/` is no longer written and can be deleted.
- For quota in OpenCode, install [`@slkiser/opencode-quota`](https://github.com/slkiser/opencode-quota) >= `6.4.0` (see [Quota](#quota)).

## Local Testing

To test and develop the plugin locally with OpenCode before publishing:

1. **Build the plugin locally**:
   Clone the repository, install dependencies, and build the source code:
   ```bash
   npm install
   npm run build
   ```

2. **Configure OpenCode to use the local build**:
   In the target project where you want to test the plugin, open your `opencode.json` (or `~/.config/opencode/opencode.json` for global testing) and add the absolute local path to the plugin:
   ```json
   {
     "$schema": "https://opencode.ai/config.json",
     "plugins": ["/absolute/path/to/opencode-agy-auth"]
   }
   ```
   *Note: OpenCode also supports dropping plugin files directly into the `.opencode/plugins/` folder in your project.*

3. **Verify the plugin**:
   Launch OpenCode in your target project. OpenCode will automatically resolve and load your local plugin directory. You can test your changes by running `npm run build` in the plugin directory and restarting your OpenCode session.

## Pre-release Channel

To test bleeding-edge features or upcoming changes before official releases, install the `@alpha` distribution tag:

```bash
opencode plugin add @anthonyhaussman/opencode-agy-auth@alpha
```

Or configure it directly in your `opencode.json`:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["@anthonyhaussman/opencode-agy-auth@alpha"]
}
```

> [!WARNING]
> **Instability Warning**: The `@alpha` release contains experimental features and active development builds. It may be unstable or cause disruptions in session authentication and model requests. Use only for testing and development. For day-to-day work, use the stable release.

## Star History & Support

If this plugin saved you time or made using Antigravity models in OpenCode smoother, consider giving the repository a star on [GitHub](https://github.com/anthonyhaussman/opencode-agy-auth) - it helps others discover the project.
