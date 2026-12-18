<p align="center">
  <a href="https://github.com/slkiser/opencode-quota">
    <picture>
      <source srcset="https://shawnkiser.com/opencode-quota/opencode-quota-logo-dark.svg" media="(prefers-color-scheme: dark)">
      <source srcset="https://shawnkiser.com/opencode-quota/opencode-quota-logo-light.svg" media="(prefers-color-scheme: light)">
      <img src="https://shawnkiser.com/opencode-quota/opencode-quota-logo-light.svg" alt="OpenCode Quota logo">
    </picture>
  </a>
</p>
<p align="center">Quota, usage, and token visibility across OpenCode 1 and your terminal.</p>
<p align="center">
  <a href="https://www.npmjs.com/package/@slkiser/opencode-quota"><img alt="npm" src="https://img.shields.io/npm/v/%40slkiser%2Fopencode-quota?style=flat-square" /></a>
  <a href="https://www.npmjs.com/package/@slkiser/opencode-quota"><img alt="npm downloads" src="https://img.shields.io/npm/dm/%40slkiser%2Fopencode-quota?style=flat-square" /></a>
  <a href="https://github.com/slkiser/opencode-quota/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/slkiser/opencode-quota/ci.yml?style=flat-square&branch=main&label=CI" /></a>
  <a href="./LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/License-MIT-yellow.svg?style=flat-square" /></a>
</p>

<p align="center">
  <a href="https://github.com/slkiser/opencode-quota"><img src="https://shawnkiser.com/opencode-quota/opencode-quota-sidebar.webp" alt="OpenCode Quota sidebar" /></a>
</p>

---

## Install

```bash
npx @slkiser/opencode-quota@4 init
```

Restart OpenCode and run `/quota` (or `opencode-quota show` in your terminal). If you enabled the sidebar or compact status line, check the session sidebar or below the message box.

> [!IMPORTANT]
> This is the **OpenCode 1 (v4.x)** README. Node.js `>= 22` is required. Using **OpenCode 2**? Install v6 (`@latest`) and see the [v6 README](https://github.com/slkiser/opencode-quota/blob/main/README.md).

Upgrading from v3? Read the [v4 migration guide](docs/readme/v4-migration.md). `init` pins existing `@slkiser/opencode-quota` or `@slkiser/opencode-quota@latest` entries to `@4`, because OpenCode Quota 6 (`@latest`) needs OpenCode 2.

<details>
<summary>Install manually with <code>opencode.json</code> and <code>tui.json</code></summary>

Add `@slkiser/opencode-quota@4` to `opencode.jsonc` (or `opencode.json`) for server/Web commands, and to `tui.jsonc` (or `tui.json`) for TUI commands and displays, keeping any existing plugins:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugin": ["@slkiser/opencode-quota@4"],
}
```

```jsonc
{
  "$schema": "https://opencode.ai/tui.json",
  "plugin": ["@slkiser/opencode-quota@4"],
}
```

Then configure `opencode-quota/quota-toast.jsonc`. See [Manual install](docs/readme/manual-install.md) for the full setup.

</details>

## What you get

- **TUI** — A session sidebar panel, a compact status line on Home and below the message box, popup toasts, reset notifications, and slash commands.
- **Web & Desktop** — Slash commands for quota, setup diagnostics, pricing refresh, and token reports.
- **Terminal** — Check quota and setup with `opencode-quota show` and `opencode-quota status`, even when OpenCode is closed.
- **Scripts & monitoring** — [JSON output, an export file, and OpenTelemetry metrics](docs/readme/external-integration.md) for status bars and CI.

Customize displays, accounting detail, fixed-window runway estimates, reset notifications, and subagent token totals in [Configuration](docs/readme/configuration.md).

## Commands

| Command | What it does |
| --- | --- |
| `/quota` | Show current quota |
| `/quota_status` | Diagnose setup, logins, providers, pricing, and notices |
| `/quota_announcements` | Read active bundled maintainer notices |
| `/pricing_refresh` | Refresh local runtime pricing from `models.dev` |
| `/tokens_today` · `/tokens_daily` | Show tokens used today or in the last 24 hours |
| `/tokens_weekly` · `/tokens_monthly` | Show tokens used in the last 7 or 30 days (including pricing) |
| `/tokens_all` | Show tokens used across all local history |
| `/tokens_session` · `/tokens_session_all` | Show current session tokens (or include descendant sessions) |
| `/tokens_between YYYY-MM-DD YYYY-MM-DD` | Show tokens used between two dates |

### Terminal

Use the CLI for setup, updates, terminal checks, and custom providers:

| Command | What it does |
| --- | --- |
| `npx @slkiser/opencode-quota@4 init` | Set up OpenCode Quota |
| `npx @slkiser/opencode-quota@4 show` | Show current quota |
| `npx @slkiser/opencode-quota@4 status` | Check configuration and provider problems |
| `npx @slkiser/opencode-quota@4 provider add` | Add or update a custom provider |
| `npx @slkiser/opencode-quota@4 update` | Update an existing installation |

Run `npx @slkiser/opencode-quota@4 --help` for options. See [External integration](docs/readme/external-integration.md#1-get-json-from-a-command) for JSON, scripts, and CI examples.

## Providers

Most providers work automatically once you sign in with `/connect` in OpenCode. Open any **Needs setup** link below for providers that need extra setup, or see the [Providers guide](docs/readme/providers.md).

### Pre-configured American providers

<details>
<summary><strong>Personal</strong></summary>

| Provider           | Auth/setup                                                     | Data from          | Reports            |
| ------------------ | -------------------------------------------------------------- | ------------------ | ------------------ |
| Anthropic (Claude) | [Needs setup](docs/readme/providers.md#anthropic-claude)       | Local CLI/OAuth    | Quota              |
| Chutes AI          | Automatic                                                      | Remote API         | Quota              |
| Cursor             | [Needs setup](docs/readme/providers.md#cursor)                 | Local estimate     | Budget and spend   |
| GitHub Copilot     | Automatic                                                      | Remote API         | Budget and usage   |
| Google AGY         | [Needs setup](docs/readme/providers.md#google-agy-quick-setup) | Remote API         | Quota              |
| Kilo Gateway       | Automatic                                                      | Remote API         | Quota and balance  |
| NanoGPT            | Automatic                                                      | Remote API         | Quota and balance  |
| Ollama Cloud       | Automatic                                                      | Remote API         | Quota and balance  |
| OpenAI             | Automatic                                                      | Remote API         | Quota              |
| OpenCode Go        | Automatic                                                      | Remote API         | Quota              |
| OpenCode Zen       | [Needs setup](docs/readme/providers.md#opencode-zen)           | Remote API         | Budget and balance |
| OpenRouter         | Automatic                                                      | Remote API         | Budget and spend   |
| Synthetic          | Automatic                                                      | Remote API         | Quota              |
| xAI SuperGrok      | Automatic                                                      | Remote API         | Quota              |

</details>

<details>
<summary><strong>Business / Enterprise</strong></summary>

| Provider                | Auth/setup                                                     | Data from          | Reports            |
| ----------------------- | -------------------------------------------------------------- | ------------------ | ------------------ |
| Anthropic (Claude)      | [Needs setup](docs/readme/providers.md#anthropic-claude)       | Local CLI/OAuth    | Quota              |
| Chutes AI               | Automatic                                                      | Remote API         | Quota              |
| Cursor                  | [Needs setup](docs/readme/providers.md#cursor)                 | Local estimate     | Budget and spend   |
| Gemini CLI              | [Needs setup](docs/readme/providers.md#gemini-cli)             | Remote API         | Quota              |
| GitHub Copilot          | [Needs setup](docs/readme/providers.md#github-copilot)         | Remote API         | Budget and usage   |
| Google AGY              | [Needs setup](docs/readme/providers.md#google-agy-quick-setup) | Remote API         | Quota              |
| NanoGPT                 | Automatic                                                      | Remote API         | Quota and balance  |
| OpenAI                  | Automatic                                                      | Remote API         | Quota              |
| OpenCode Zen            | [Needs setup](docs/readme/providers.md#opencode-zen)           | Remote API         | Budget and balance |
| OpenRouter              | Automatic                                                      | Remote API         | Budget and spend   |
| Synthetic               | Automatic                                                      | Remote API         | Quota              |
| xAI SuperGrok           | Automatic                                                      | Remote API         | Quota              |

Gemini CLI works only with Gemini Code Assist Standard or Enterprise (organization) accounts. Personal Google users should use Google AGY.

</details>

### Pre-configured Chinese providers

<details>
<summary><strong>Personal</strong></summary>

| Provider                      | Auth/setup                                                                   | Data from      | Reports            |
| ----------------------------- | ---------------------------------------------------------------------------- | -------------- | ------------------ |
| Alibaba Coding Plan           | Automatic                                                                    | Local estimate | Quota              |
| Alibaba Personal Token Plan   | [Needs setup](docs/readme/providers.md#alibaba-personal-token-plan)          | Official CLI   | Quota              |
| DeepSeek                      | Automatic                                                                    | Remote API     | Balance and status |
| Kimi Code                     | Automatic                                                                    | Remote API     | Quota              |
| Kimi Code (CN)                | Automatic                                                                    | Remote API     | Quota              |
| MiniMax Token Plan            | Automatic                                                                    | Remote API     | Quota              |
| MiniMax Token Plan (CN)       | Automatic                                                                    | Remote API     | Quota              |
| Xiaomi MiMo                   | [Needs setup](docs/readme/providers.md#xiaomi-mimo)                          | Dashboard API  | Quota and balance  |
| Z.ai Coding Plan              | Automatic                                                                    | Remote API     | Quota              |
| Zhipu Coding Plan             | Automatic                                                                    | Remote API     | Quota              |

</details>

<details>
<summary><strong>Business / Team</strong></summary>

| Provider                 | Auth/setup | Data from  | Reports |
| ------------------------ | ---------- | ---------- | ------- |
| Kimi Code                | Automatic  | Remote API | Quota   |
| Kimi Code (CN)           | Automatic  | Remote API | Quota   |
| MiniMax Token Plan       | Automatic  | Remote API | Quota   |
| MiniMax Token Plan (CN)  | Automatic  | Remote API | Quota   |
| Zhipu Coding Plan        | Automatic  | Remote API | Quota   |

These vendors offer team or business plans, but the current integrations report only the configured member API key rather than organization-wide usage.

</details>

### Custom providers

Add a provider that uses a remote quota API or tracks a local usage estimate:

```bash
npx @slkiser/opencode-quota@4 provider add
```

The guided setup previews the change before saving. See the [custom-provider guide](docs/readme/providers.md#custom-providers) for details.

## Updating

OpenCode 1 users stay on v4.x (`@4`): OpenCode Quota 6 (`@latest`) requires OpenCode 2. Close OpenCode, preview the update, then apply and restart:

```bash
npx @slkiser/opencode-quota@4 update --dry-run
npx @slkiser/opencode-quota@4 update
```

`update` previews all config and cache changes first and never moves or deletes secrets. See [Updating safely](docs/readme/updating.md) for `--yes`, cache cleanup, and manual credential steps.

<details>
<summary>Breaking changes since 4.10.3</summary>

- Qwen Code was removed because Qwen ended its OAuth free tier; use Alibaba Coding Plan.
- Google Antigravity was removed because its companion plugin is archived and Google rejects it; use Google AGY.
- Personal Google accounts can no longer use Gemini CLI because Google ended them on 2026-06-18; use Google AGY.
- OpenCode Zen now uses your `opencode console login` session; the copied Console cookie file is no longer read. See [OpenCode Zen setup](docs/readme/providers.md#opencode-zen).

</details>

## Troubleshooting

Run `/quota_status` in OpenCode, or `npx @slkiser/opencode-quota@4 status` in a terminal, to check your config, logins, providers, and pricing.

| Problem | What to check |
| --- | --- |
| Slash commands or TUI panels missing | Confirm `@slkiser/opencode-quota@4` is in `opencode.jsonc` (or `.json`) and `tui.jsonc` (or `.json`), then restart OpenCode. |
| Missing provider | Confirm the provider appears in `/quota_status` and sign in again with `/connect`. |
| Companion auth plugin | List it **before** `@slkiser/opencode-quota@4` in `opencode.json`. |
| Empty token reports | Start OpenCode once so it creates `opencode.db`, then use a model. |
| Stale pricing | Run `/pricing_refresh`. |

[More troubleshooting](docs/readme/troubleshooting.md)

## Reference

[Manual install](docs/readme/manual-install.md) · [Configuration](docs/readme/configuration.md) · [Providers](docs/readme/providers.md) · [Troubleshooting](docs/readme/troubleshooting.md) · [External integration](docs/readme/external-integration.md) · [Updating](docs/readme/updating.md) · [v4 migration](docs/readme/v4-migration.md)

[OpenCode docs](https://opencode.ai/docs/) · [OpenCode config](https://opencode.ai/docs/config/) · [OpenCode plugins](https://opencode.ai/docs/plugins/) · [OpenCode TUI](https://opencode.ai/docs/tui/) · [models.dev pricing](https://models.dev/) · [Node.js downloads](https://nodejs.org/en/download)

## Contributors

Thanks to everyone who has contributed to OpenCode Quota.

<a href="https://github.com/slkiser/opencode-quota/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=slkiser/opencode-quota" />
</a>

## License

MIT. OpenCode Quota is not built by the OpenCode team and is not affiliated with OpenCode or any provider listed above.
