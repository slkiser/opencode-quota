<p align="center">
  <a href="https://github.com/slkiser/opencode-quota">
    <picture>
      <source srcset="https://shawnkiser.com/opencode-quota/opencode-quota-logo-dark.svg" media="(prefers-color-scheme: dark)">
      <source srcset="https://shawnkiser.com/opencode-quota/opencode-quota-logo-light.svg" media="(prefers-color-scheme: light)">
      <img src="https://shawnkiser.com/opencode-quota/opencode-quota-logo-light.svg" alt="OpenCode Quota logo">
    </picture>
  </a>
</p>
<p align="center">Quota, usage, and cost across OpenCode TUI, CLI, Web, and Desktop.</p>
<p align="center">
  <a href="https://www.npmjs.com/package/@slkiser/opencode-quota"><img alt="npm" src="https://img.shields.io/npm/v/%40slkiser%2Fopencode-quota?style=flat-square" /></a>
  <a href="https://www.npmjs.com/package/@slkiser/opencode-quota"><img alt="npm downloads" src="https://img.shields.io/npm/dm/%40slkiser%2Fopencode-quota?style=flat-square" /></a>
  <a href="https://github.com/slkiser/opencode-quota/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/slkiser/opencode-quota/ci.yml?style=flat-square&branch=main&label=CI" /></a>
  <a href="./LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/License-MIT-yellow.svg?style=flat-square" /></a>
</p>
<p align="center">
  <a href="README.md">English</a> |
  <a href="docs/readme/i18n/README.zh.md">简体中文</a> |
  <a href="docs/readme/i18n/README.zht.md">繁體中文</a> |
  <a href="docs/readme/i18n/README.fr.md">Français</a> |
  <a href="docs/readme/i18n/README.de.md">Deutsch</a> |
  <a href="docs/readme/i18n/README.ja.md">日本語</a> |
  <a href="docs/readme/i18n/README.es.md">Español</a>
</p>

<p align="center">
  <a href="https://github.com/slkiser/opencode-quota"><img src="https://shawnkiser.com/opencode-quota/opencode-quota-hero.webp" alt="OpenCode Quota in OpenCode: the sidebar, the quota window's Usage and Limits tabs, and its settings" /></a>
</p>

---

## Install

```bash
opencode plugin add @slkiser/opencode-quota
```

Restart OpenCode and type `/quota` to see your limits. In the TUI, click a tab or press `Tab` to switch views. Press `Esc` to close.

> [!IMPORTANT]
> **OpenCode 2.x (`2.0.28+`)** uses v6 (`@latest`). Terminal commands also need Node.js `22.13+` or `23.4+`.
>
> **OpenCode 1.x** requires v4. Run `npx @slkiser/opencode-quota@4 init` instead. See the [OpenCode 1 README](https://github.com/slkiser/opencode-quota/blob/release/4.x/README.md).

<details>
<summary>Install manually with <code>opencode.json</code></summary>

Add the plugin to `opencode.json` or `opencode.jsonc`, keeping any existing plugins. Use `~/.config/opencode` for all projects or your project's folder for just that project.

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugin": ["@slkiser/opencode-quota"],
}
```

One entry loads both the server and the TUI.

</details>

## What you get

- **TUI** — A sidebar panel, a status line below or above the message box, notifications and the `/quota` window.
- **Desktop** (experimental, OpenCode `2.6.0+`) — Track limits in the side panel, titlebar, composer, bottom strip and toasts. Explore daily usage and edit settings in Desktop.
- **Web** — `/quota`, `/quota_usage` and `/quota_status` post reports in the chat. The AI never sees them.
- **Terminal** — Check your quota even when OpenCode is closed.

For scripts and status bars, Quota also provides [JSON output, an export file and metrics](docs/readme/external-integration.md).

## Commands

| Command | TUI window tab | Desktop & Web chat report |
| --- | --- | --- |
| `/quota` | Limits | Limits and the last 7 days of usage |
| `/quota_usage [range]` | Usage | Tokens and API cost |
| `/quota_status` | Plugin | Logins, providers, pricing and setup notices |
| `/quota_settings` | Settings | TUI only |

**Desktop** — Open **Quota** from the command palette for **Limits** or **Quota Usage** for **Cost**. Switch to **Tokens**, filter by provider, range or session, and select a model for details.<br>
**Web** — Chat reports only. On both Desktop and Web, slash commands post reports without triggering an AI reply.

**Usage ranges** — `today` (default), `24h`, `7d`, `30d`, `90d`, `all`, `session` (including subagents) or `between YYYY-MM-DD YYYY-MM-DD`.

Your project's OpenCode prices take priority for usage history. See [pricing overrides and connected provider prices](docs/readme/configuration.md).

### Terminal

With OpenCode open or closed:

```bash
npx @slkiser/opencode-quota@latest show
npx @slkiser/opencode-quota@latest status
```

`show` displays quota. `status` checks your setup. Both accept `--provider <id>` and `--json`. `show --json` also accepts `--threshold <pct>` for low-quota alerts.

See [how terminal commands differ](docs/readme/troubleshooting.md#terminal-commands).

## Settings

Open `/quota_settings` in the TUI or **Settings → Quota** (**Quota Settings**) in Rune Desktop to customize Sidebar, Collapsed, Status line and Toast in a 1:1 preview. Drag sidebar providers, rows and dividers, change colors live and simulate warnings, low quota or errors.

In the TUI, choose **Classic** under **Plugin → Settings menu** to bring back the **Layout** and **Colors** tabs.

Quota saves to `opencode-quota/settings.jsonc` in OpenCode's config folder and preserves your comments. Edit the file directly for custom providers, the Claude CLI path or the export path.

Add `"---"` to `sidebar.providerOrder` for a divider. For rounded ends, change `layout.bar` from square `blocks` (default) to `rounded-blocks` or `rounded-shades`. Terminals need a Nerd Font or Powerline-patched font with rounded glyphs. [Settings, defaults and where they appear in TUI and Desktop](docs/readme/configuration.md)

## Providers

Sign in with `/connect` to see your provider. Turn individual providers on or off in `/quota_settings` → **Providers**.

<details>
<summary>25 supported providers, plans and setup notes</summary>

<table>
<tr>
<td valign="top">

| American | Plans |
| --- | --- |
| [Anthropic (Claude)](docs/readme/providers.md#anthropic-claude)\* | Personal · Business |
| [Claude API](docs/readme/providers.md#claude-api)\* | Personal · Business |
| Command Code | Personal · Business |
| [Cursor](docs/readme/providers.md#cursor)\* | Personal · Business |
| [Gemini CLI](docs/readme/providers.md#gemini-cli)\* | Business |
| GitHub Copilot | Personal · [Business](docs/readme/providers.md#github-copilot)\* |
| [Google AGY](docs/readme/providers.md#google-agy-quick-setup)\* | Personal · Business |
| [Google AGY (ACP)](docs/readme/providers.md#google-agy-acp)\* | Personal · Business |
| Google AI Plan | Personal |
| Ollama Cloud | Personal |
| OpenAI | Personal · Business |
| OpenCode Go | Personal |
| OpenCode Zen | Personal · Business |
| OpenRouter | Personal · Business |
| xAI | Personal · Business |

</td>
<td valign="top">

| Chinese | Plans |
| --- | --- |
| [Alibaba Coding Plan](docs/readme/providers.md#alibaba-coding-plan)\* | Personal |
| [Alibaba Token Plan](docs/readme/providers.md#alibaba-token-plan)\* | Personal · Business |
| DeepSeek | Personal |
| Kimi Code | Personal · Business |
| Kimi Code (CN) | Personal · Business |
| MiniMax Token Plan | Personal · Business |
| MiniMax Token Plan (CN) | Personal · Business |
| [Xiaomi MiMo](docs/readme/providers.md#xiaomi-mimo)\* | Personal |
| Z.ai Coding Plan | Personal · Business |
| Zhipu Coding Plan | Personal · Business |

</td>
</tr>
</table>

\* Follow the linked setup instructions for these providers or plans. The rest work once you sign in.

- **ChatGPT** — Sign in with Codex in OpenCode. If you use **Sign in with ChatGPT**, [enable Codex CLI quota](docs/readme/providers.md#openai-and-xai).
- **Gemini** — Gemini CLI works only with Gemini Code Assist Standard or Enterprise (organization) accounts. For personal Google accounts, use Google AGY or Google AI Plan.
- **Chinese business plans** — You see only your own API key's usage. Alibaba Token Plan shows one Credits row per seat.
- **API keys** — Quota uses keys from OpenCode or an [environment variable](docs/readme/providers.md#api-keys).

[What each provider reports](docs/readme/providers.md#pre-configured-providers)

</details>

### Custom providers

Track another provider through its quota API or a local estimate. [Ask your agent to add a custom provider](docs/readme/providers.md#custom-providers), then enable it in `/quota_settings` → **Providers**. Custom providers start switched off.

### External sources

Companion plugins, account rotators and scripts can drop a JSON file in `sources/` beside `snapshot-v6.json`. OpenCode Quota displays the quota automatically. See the [source format](docs/readme/external-integration.md#publish-quota-from-a-plugin-or-tool).

## Updating

```bash
opencode plugin update
```

Restart OpenCode. If you're coming from 4.x or 5.x, your settings convert automatically on first start. The old `/tokens_*` commands still work.

[Updating guide](docs/readme/updating.md)

## Troubleshooting

Run `/quota_status` to check your logins, providers and pricing. With OpenCode closed, run `npx @slkiser/opencode-quota@latest status`.

| Problem | What to check |
| --- | --- |
| Missing provider | Sign in again with `/connect` in OpenCode 2. |
| Cursor or Google companion plugin | List it **before** `@slkiser/opencode-quota` in `opencode.json`. |
| `claude` or `bl` not found | Check the [service environment](docs/readme/troubleshooting.md#service-environment). |
| Empty `/quota_usage` | Start OpenCode and use a model first. |
| Missing Desktop interface | Use OpenCode `2.6.0+` and enable Quota in **Settings → Extensions → Plugins**. Web has no plugin interface. |

[More troubleshooting](docs/readme/troubleshooting.md)

## Reference

[Configuration](docs/readme/configuration.md) · [Providers](docs/readme/providers.md) · [Troubleshooting](docs/readme/troubleshooting.md) · [External integration](docs/readme/external-integration.md) · [Updating](docs/readme/updating.md)

[OpenCode docs](https://opencode.ai/docs/) · [OpenCode config](https://opencode.ai/docs/config/) · [OpenCode plugins](https://opencode.ai/docs/plugins/) · [OpenCode TUI](https://opencode.ai/docs/tui/) · [models.dev pricing](https://models.dev/) · [Node.js downloads](https://nodejs.org/en/download)

## Contributors

Thanks to everyone who has contributed to OpenCode Quota.

<a href="https://github.com/slkiser/opencode-quota/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=slkiser/opencode-quota" />
</a>

## License

MIT. OpenCode Quota is not built by the OpenCode team and is not affiliated with OpenCode or any provider listed above.
