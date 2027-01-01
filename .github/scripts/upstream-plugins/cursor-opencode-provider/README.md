# cursor-opencode-provider

Use [Cursor](https://cursor.com) subscription models from [OpenCode](https://opencode.ai) by speaking Cursor's Connect-RPC agent protocol.

AI SDK `LanguageModelV3` provider plus an OpenCode plugin for auth and model discovery. Runs encode/decode Cursor's protobuf agent protocol over HTTP/2 — not a generic chat-completions API.

> **OpenCode 1.x / 2.x natively**, and unchanged through [OCP](https://github.com/oakimov/opencode-plugin-compat) on Kilo Code, MiMo Code, pi, oh-my-pi, and DeepSeek Harness. See [Coding-agent compatibility](#coding-agent-compatibility).
>
> **Status:** Auth, discovery, streaming, and tools work end-to-end. See [Known limitations](#known-limitations).

## Coding-agent compatibility

One package. Other hosts adapt through [OCP](https://github.com/oakimov/opencode-plugin-compat) — no provider fork.

| Coding agent | How this package runs |
|---|---|
| **OpenCode 1.x** | Native plugin — [setup](docs/opencode-1.md) |
| **OpenCode 2.x** | Native plugin — [setup](docs/opencode-2.md) |
| **Kilo / MiMo Code** | Unchanged via OCP's OpenCode-clone layer |
| **pi / oh-my-pi** | Unchanged via `@opencode-compat/pi-bridge` |
| **DeepSeek Harness** | Unchanged via `@opencode-compat/dsh-bridge` |

Host guides: [OpenCode clones](https://github.com/oakimov/opencode-plugin-compat/blob/main/docs/hosts/opencode-clones.md) · [Pi family](https://github.com/oakimov/opencode-plugin-compat/blob/main/docs/hosts/pi-family.md) · [DSH](https://github.com/oakimov/opencode-plugin-compat/blob/main/docs/hosts/dsh-family.md).

## Demo

![OpenCode running a Grok model via cursor-opencode-provider](https://raw.githubusercontent.com/oakimov/cursor-opencode-provider/main/assets/opencode-grok.png)

## Features

- Auth via browser OAuth (PKCE) or a [Grok Build API key](https://docs.grok.com/build/agents-window/security/api-keys#create-a-key)
- Live model discovery with local cache; OpenCode 2.x refreshes an expired catalog on host activity without reloading the Location
- Streaming Runs with HTTP/2 health checks, held-tool continuations, and checkpoint-based recovery
- Tools from the advertised OpenCode catalog (Task → `task` / `subagent`; OCP translates other host vocabularies)
- [OpenCode 2.x MCP tools](docs/opencode-2.md#mcp-tools) follow the host's Code Mode settings. Set `codemode: false` on a server to expose its tools individually.
- Native Cursor compaction (`summarize_action`) for Cursor models; image input only where live probes recorded a positive result
- Reasoning deltas, plan/todo display bridges, and priced Fast / long-context catalog entries
- OpenCode 2.x: Cursor plan usage (lanes, pace, reset, 7-day spend, extra usage) in the TUI sidebar and prompt footer, as a desktop app composer pill, and as the `cursor.usage` RPC ([guide](docs/opencode-2.md#usage-limits))

## Requirements

- [Bun](https://bun.sh) (development and tests)
- [OpenCode](https://opencode.ai), or a host via [OCP](https://github.com/oakimov/opencode-plugin-compat)
- An active Cursor account with API access

## Installation

| Host | Guide |
|------|--------|
| **OpenCode 1.x** | [docs/opencode-1.md](docs/opencode-1.md) — classic `plugin`, optional 1.18 `plugin/v2` |
| **OpenCode 2.x** | [docs/opencode-2.md](docs/opencode-2.md) — package name in `plugins`, no subpath |
| **Other agents** | [Coding-agent compatibility](#coding-agent-compatibility) |

Do not load the 1.x and 2.x entrypoints in the same host.

OpenCode 1.x (`~/.config/opencode/opencode.json`):

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugin": ["cursor-opencode-provider"]
}
```

OpenCode 2.x (prefer a dedicated `OPENCODE_CONFIG_DIR`):

```json
{
  "plugins": ["cursor-opencode-provider@latest"]
}
```

`@latest` updates by itself; with the bare name, run `opencode2 plugin update`.
OpenCode Desktop (2.6+) then asks you to enable the plugin and its `server-rpc`
capability, which the Cursor usage pill needs. It asks again when an update
changes the plugin's desktop files. See [usage limits](docs/opencode-2.md#usage-limits).

```bash
npm install cursor-opencode-provider   # or: bun add cursor-opencode-provider
# pin if desired: cursor-opencode-provider@0.10.0
```

From source: `git clone … && bun install && bun run build`. Local clones, `plugin/v2`, and leftover `providers.cursor` cleanup are in the host guides.

## OpenCode setup

Follow [OpenCode 1.x](docs/opencode-1.md) or [OpenCode 2.x](docs/opencode-2.md) for host config and local wiring.

### Authenticate

| Host | How |
|------|-----|
| **1.x** | `opencode auth login` → **cursor** |
| **2.x** | `/connect` → **Cursor** (`CURSOR_API_KEY` is also picked up) |

Then use **browser login** (PKCE) or paste a legacy (`crsr_…`) or fine-grained (`grok_…`) API key from the [Cursor API Keys page](https://cursor.com/dashboard/api). For a fine-grained key, select the [Sign in to the Cursor CLI and SDK permission](https://docs.grok.com/build/agents-window/security/api-keys#permissions).

After login, models land in `<host-cache>/cursor-models.json`. Conversation snapshots live under `<host-cache>/cursor-conversations/` (gzip protobuf, one file per host session). Retention defaults to 24 h via [`CURSOR_PROVIDER_CACHE_TTL_MS`](#environment-variables). Startup and reload recheck Cursor's model list even when that file is still fresh. OpenCode 2.x also rechecks it after expiry on host activity. A failed refresh keeps the last good catalog.

### Paths (host cache)

Resolved in order: `createCursor({ cacheDir })` → structural host path bridge → native OpenCode (`$XDG_CACHE_HOME/opencode` or `~/.cache/opencode`).

| Kind | Default (OpenCode) |
|------|--------------------|
| Model / conversation cache | `~/.cache/opencode/` |
| Cursor usage (one file per account, no token) and its display switch | `~/.cache/opencode/cursor-usage/` |
| Project metadata (`agent-tools`, terminals, …) | `~/.cache/opencode/projects/<slug>/` |
| Auth (`auth.json`) | `~/.local/share/opencode/` (`$XDG_DATA_HOME/opencode/` when set) |
| Config | `~/.config/opencode/` |

### Select a model

```bash
opencode run --model cursor/composer-2.5 "Hello from Cursor via OpenCode"
```

#### Variants

Cursor parameters (effort, thinking, fast, context tier, …) appear as OpenCode model variants. The TUI variant dialog / `variant_cycle` (default `ctrl+t`) selects them; the map is sent as `requested_model.parameters`.

Picker keys are the **delta after the model name** (`High`, `No Thinking Low`, `High 500k`), not Cursor's full display string. Fast / dedicated-tier entries also drop a redundant `Fast` or tier token. An empty delta is keyed `Standard` (OpenCode reserves `default` for "no variant"). A pick saved under an old full-name key (for example `grok-4.7#Grok 4.7 High 500k`) no longer matches until re-selected: both hosts reject the prompt instead of running another variant.

A pick from a model list that predates a parameter Cursor added later keeps its values only when the new parameter cannot raise spend: `fast` becomes `false`, and a missing context tier is filled only outside max mode. A pick that names its context tier keeps it. Any other new parameter, a value Cursor changed or removed, or more than one fitting variant fails until you pick a variant again. A `reasoningEffort` option the model does not offer (in max mode, when `maxMode` is set) fails the same way; a model without an effort parameter ignores it.

#### 1M / long context and Fast

When Cursor offers a long-context tier, the plugin adds `<id>-1m` (and similar for other marked tiers such as `grok-4.7-500k`) with that window's `limit.context`, only that tier's variants, and the real Cursor id in `options.cursorModelId`. Output limit is `128000` on 1M entries (`32000` on base).

A published Fast rate becomes `<id>-fast` (or `<id>-1m-fast`). Reselect any saved Fast choice under the new entry.

Context limits prefer live `AvailableModels`, then the generated Cursor docs table, then a `200000` fallback. Docs never invent variants Cursor did not advertise.

#### Image input and Max mode

Image input is advertised only for models with a positive probe in [`src/image-input-data.ts`](src/image-input-data.ts). Probe with `bun run generate:images`; check coverage with `bun run generate:images:check`. For optional [original images, PDFs and videos on OpenCode 2.x](docs/opencode-2.md#original-images-pdfs-and-videos), configure the plugin entry. Video questions run without tools, including after a reconnect. Ordinary image attachments go through Cursor's selected-images path; generated / copied images save via `cursor_image_save` under host write permissions.

While one or more GenerateImage calls are open, an image write without a call id is protected even if its bytes match an attachment. For example, if two different images target `assets/sample.png`:

| Second write | Result |
| --- | --- |
| Alternate path approved and saved | The first image stays at `assets/sample.png`. The second write reports `assets/sample-<hash12>.png` (with a numeric suffix if needed). |
| Alternate path refused or save failed | The first image stays in place. The error names the last path attempted. |

The saver requests permission for the alternate path. Only a unique generation can acknowledge the result for automatic recovery. Explicit writes with their own call id retain their overwrite behavior.

Max mode follows Cursor's variant markers (including `*-1m` and other max tiers) or `providerOptions.cursor.maxMode`. There is no separate Max Mode chrome in OpenCode.

#### Compaction

When Cursor is the compaction model, OpenCode uses Cursor's own `summarize_action`. Mid-turn compaction ends the held turn first. It summarizes in place when Cursor's checkpoint covers the host history, and imports the transcript first when the checkpoint lacks it. OpenCode 2.x answers the `compaction` hook with that summary. Compaction on another provider rebases the next Cursor turn from the compacted host history. OpenCode 2.x honors `agents.compaction.model` by default. To keep Cursor sessions on native compaction while other sessions use the configured model, set [`CURSOR_OPENCODE2_NATIVE_COMPACTION=1`](docs/opencode-2.md#compaction-with-another-provider) before starting OpenCode.

A history import follows the provider's Run retry policy. Its reply is discarded.

#### Side questions and warming

OpenCode 2.x [side questions and warming](docs/opencode-2.md#side-questions-and-warming)
can read the session's context without running tools or replacing its checkpoint.

### Progress notes

On OpenCode 1.x and 2.x, a progress note appears as ordinary assistant text
even with reasoning hidden. This works across models. Cursor can mark a note
only at the end of a thinking block, so on tool-enabled turns thinking appears
one block at a time. An explicit `narration: false` keeps the block in reasoning.

When ordinary assistant text follows a thinking block, only an explicit
`narration: true` makes the block visible. Without a marker, the provider
infers a note only from the second of two completed, nonempty default-style
blocks immediately before a tool, question or turn end. That guess can still
mistake a reasoning summary for a note. Other unmarked styles and incomplete
blocks stay in reasoning. Tool-free titles and summaries never promote thinking.
As with other text, a visible note can enter assistant history on a rebuild.

### apply_patch / patch on GPT models

The current tool catalog determines whether a file change uses native `edit`
or a patch. For a correlated native edit, an LF reply for a CRLF file no longer
puts unchanged lines in history just because the line endings differ. Native
edits match text without the file’s leading UTF-8 byte order mark. The provider
checks for overlapping matches and refuses unsafe mixed-ending edits on 1.x.
Direct writes and explicit line-ending changes keep their original handling.
See [OpenCode 1.x](docs/opencode-1.md) and [OpenCode 2.x](docs/opencode-2.md).

## Programmatic usage

```ts
import { createCursor } from "cursor-opencode-provider"

const cursor = createCursor({
  name: "cursor",
  accessToken: process.env.CURSOR_ACCESS_TOKEN,
  // apiBaseURL, agentBaseURL, cacheDir, telemetryEnabled, retry, continuation
})

const model = cursor.languageModel("composer-2.5")
```

One credential source, first wins: `getAccessToken` (renewable), then `accessToken` (JWT as-is), then `apiKey` (`crsr_…` or `grok_…`, exchanged near expiry). Legacy `baseURL` aliases `agentBaseURL`. Without an explicit agent host, `GetServerConfig` resolves an HTTPS `*.cursor.sh` Run host once per process (in memory only).

Shell results, terminal files, and `agent-tools/` spills are covered in [OpenCode 1.x](docs/opencode-1.md#shell-failures-and-interruption) and [OpenCode 2.x](docs/opencode-2.md#feature-parity-vs-the-classic-plugin). On OpenCode 2.x, soft-background and spawn use the host shell tool with a synthetic AwaitShell view and filtered host completion notices; OpenCode 1.x keeps the classic supervisor fallback. Retry budgets and `CURSOR_ENDLESS_RETRIES` match Cursor CLI's Run loop with the same safety cutoffs (two stream-without-checkpoint resumes; a 180 s window for stalls with no host step between them).

## Environment variables

| Variable | Description |
|----------|-------------|
| `CURSOR_WEBSITE_URL` | OAuth login base (default `https://cursor.com`). For accounts without plan usage, OpenCode 2.x also sends the session cookie to this origin for the [usage summary](docs/opencode-2.md#usage-limits). Use a trusted HTTPS origin. HTTP works only on loopback. |
| `CURSOR_API_BASE_URL` | Auth / models / `GetServerConfig` (default `https://api2.cursor.sh`) |
| `CURSOR_GET_SERVER_CONFIG_TELEMETRY` | `1` / `true` to opt GetServerConfig into telemetry |
| `HTTPS_PROXY` / `https_proxy` | HTTP CONNECT proxy for HTTPS (`http://` only for the Run tunnel) |
| `NO_PROXY` / `no_proxy` | Hosts that bypass the proxy |
| `CURSOR_ENDLESS_RETRIES` | `1` / `true` bypasses retry count limits; safety cutoffs remain |
| `CURSOR_PROGRESS_CONTINUATION` | `0` / `false` / `off` / `no` turns off the progress-fragment follow-up Run |
| `CURSOR_PROVIDER_DEBUG` | `1` wire debug; `2` / `verbose` per-frame |
| `CURSOR_PROVIDER_RECOVERY_DEBUG` | Recovery metadata only (same log path) |
| `CURSOR_PROVIDER_DEBUG_FILE` | Log path (default under `$TMPDIR/cursor-provider-logs-<uid>/`) |
| `CURSOR_PROVIDER_DEBUG_LOG_MODE` | `trim` (default) or `rotate` — [rotation](docs/cache-log-runbook.md#numbered-rotation) |
| `CURSOR_PROVIDER_DEBUG_ROTATE_MAX_BYTES` | Rotate at this size (default 50 MiB) |
| `CURSOR_PROVIDER_DEBUG_ROTATE_BACKUPS` | Archives to keep (1–100, default 5) |
| `CURSOR_PROVIDER_CACHE_TTL_MS` | Snapshot retention ms (default `86400000`). Same value in every process that shares the cache |
| `CURSOR_AGENT_TRANSCRIPTS_FOLDER` | Existing directory advertised as past-chat transcripts; frozen per conversation |
| `CURSOR_USAGE_UI` | OpenCode 2.x: `0` hides Cursor usage in the TUI and desktop app, `1` (default) shows it. `/cursor-usage` flips it ([guide](docs/opencode-2.md#usage-limits)) |
| `CURSOR_OPENCODE2_DEV_ENTRY` | Absolute built entry for local 2.x (`aisdk:file://…`); set before `opencode2 service start` |
| `CURSOR_OPENCODE2_USE_LOCAL_DIST` | Local 2.x build publishes its `dist/index.js` unless `0`; `DEV_ENTRY` wins |
| `CURSOR_OPENCODE2_NATIVE_COMPACTION` | `1` / `true` keeps Cursor sessions on Cursor when the 2.x compaction agent uses another provider |
| `CURSOR_OPENCODE2_TODOS` | `1` / `true` registers in-memory 2.x `todowrite` / `todoread` |
| `XDG_CACHE_HOME` / `XDG_DATA_HOME` | Native OpenCode cache / auth roots when no bridge or `cacheDir` |

## Development

Docs index: [docs/README.md](docs/README.md). Review harness: [docs/review-harness.md](docs/review-harness.md). Architecture and release gates: [AGENTS.md](AGENTS.md).

```bash
bun install
bun run build
bun run typecheck
bun test
bun run test:node-http2
bun run live-test           # needs CURSOR_API_KEY
bun run generate:pricing && bun run check:pricing
bun run generate:images     # live image probes; :check for coverage
```

Cross-platform harness: `python3 -B scripts/test-harness.py` (`--diagnose` for prerequisites).

**HARD STOP before a version bump or `v*` tag:** in the same session, `generate:pricing` + `check:pricing` (map new display names, commit pricing data), `generate:images` (commit `image-input-data.ts`), finalize [`CHANGELOG.md`](CHANGELOG.md), **then** bump `package.json` / tag. Publish CI regenerates rates as a backstop only.

## Architecture

```
OpenCode
  └── CursorPlugin (auth, model cache)
        └── createCursor() → LanguageModelV3
              ├── session / activity   held Run + exec bridge
              ├── protocol/            protobuf, tools, thinking
              └── transport/           Connect-RPC HTTP/2
```

Module ownership and invariants live in [AGENTS.md](AGENTS.md). Cache / token / billing log reading: [docs/cache-log-runbook.md](docs/cache-log-runbook.md).

## Package exports

| Export | Contents |
|--------|----------|
| `.` | `createCursor`, classic plugin |
| `./plugin` | Classic OpenCode 1.x plugin |
| `./plugin/v2` | OpenCode 1.18 v2 (load beside classic) |
| `./plugin/opencode2` / `./server` | OpenCode 2.x plugin. An npm install loads `./server`, which also re-exports classic for the 1.18 loader |
| `./tui` | OpenCode 2.x TUI plugin: Cursor usage in the sidebar and prompt footer |
| `./rpc` | `cursorUsageRpc` definition for `client.rpc(...)` callers |
| `./gui-experimental` | OpenCode 2.6+ desktop app plugin (experimental host API, `plugin.toml`): Cursor usage as a composer pill |
| `./errors`, `./models`, `./pricing`, `./auth`, `./image-save` | Subpath APIs |

## Troubleshooting

| Symptom | What to try |
|---------|-------------|
| Disconnects / sleep-wake | `CURSOR_PROVIDER_RECOVERY_DEBUG=1`; search `recovery:` by `hostSessionId` |
| Auth / 401 mid-session | Browser sessions renew via `/oauth/token`; API keys re-exchange near JWT expiry. Sign in again if the session or key was rejected |
| Content refusal that looks like auth | A model-provider content refusal can reuse Cursor's unauthenticated/login shape. It is reported as refused (OpenCode 2: content-filter), final, with no token renewal — do not re-authenticate for that message |
| Local 2.x loads npm package | Rebuild, load the worktree plugin (not `node_modules`), unset `CURSOR_OPENCODE2_USE_LOCAL_DIST`, restart; or set `CURSOR_OPENCODE2_DEV_ENTRY` |
| Silent HTTP 200 | Need `turn_ended` / trailers; enable `CURSOR_PROVIDER_DEBUG=1` |
| Wire dumps | `CURSOR_PROVIDER_DEBUG=1` or `2`; optional `CURSOR_PROVIDER_DEBUG_FILE` |

## Security

Trust model and reporting: [SECURITY.md](SECURITY.md). Disclaimer: [DISCLAIMER.md](DISCLAIMER.md).

## Known limitations

- Progress-only fragments may get one follow-up Run so the model can call a tool or finish; opt out with `CURSOR_PROGRESS_CONTINUATION=0`
- Title / compaction helper turns (`allowTools=false`) do not continue that way
- Auto stays unpriced when billing can vary by route; priced catalog rows use Cursor's published rates (including Fast and long-context)
- Conversation bindings survive restarts via private snapshots; a failed save invalidates the prior snapshot for that session
- Direct PDFs and videos require [native media on OpenCode 2.x](docs/opencode-2.md#original-images-pdfs-and-videos). Standalone audio is unsupported. Tool-result images share a 20 MiB continuation budget.

## Changelog

See [CHANGELOG.md](CHANGELOG.md).

## License

[MIT](LICENSE)
