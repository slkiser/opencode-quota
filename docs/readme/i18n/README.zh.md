<p align="center">
  <a href="https://github.com/slkiser/opencode-quota">
    <picture>
      <source srcset="https://shawnkiser.com/opencode-quota/opencode-quota-logo-dark.svg" media="(prefers-color-scheme: dark)">
      <source srcset="https://shawnkiser.com/opencode-quota/opencode-quota-logo-light.svg" media="(prefers-color-scheme: light)">
      <img src="https://shawnkiser.com/opencode-quota/opencode-quota-logo-light.svg" alt="OpenCode Quota 标志">
    </picture>
  </a>
</p>
<p align="center">在 OpenCode 的 TUI、CLI、Web 和 Desktop 中查看配额、用量和费用。</p>
<p align="center">
  <a href="https://www.npmjs.com/package/@slkiser/opencode-quota"><img alt="npm" src="https://img.shields.io/npm/v/%40slkiser%2Fopencode-quota?style=flat-square" /></a>
  <a href="https://www.npmjs.com/package/@slkiser/opencode-quota"><img alt="npm downloads" src="https://img.shields.io/npm/dm/%40slkiser%2Fopencode-quota?style=flat-square" /></a>
  <a href="https://github.com/slkiser/opencode-quota/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/slkiser/opencode-quota/ci.yml?style=flat-square&branch=main&label=CI" /></a>
  <a href="../../../LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/License-MIT-yellow.svg?style=flat-square" /></a>
</p>
<p align="center">
  <a href="../../../README.md">English</a> |
  <a href="README.zh.md">简体中文</a> |
  <a href="README.zht.md">繁體中文</a> |
  <a href="README.fr.md">Français</a> |
  <a href="README.de.md">Deutsch</a> |
  <a href="README.ja.md">日本語</a> |
  <a href="README.es.md">Español</a>
</p>

<p align="center">
  <a href="https://github.com/slkiser/opencode-quota"><img src="https://shawnkiser.com/opencode-quota/opencode-quota-hero.webp" alt="OpenCode 中的 OpenCode Quota：侧边栏、配额窗口的 Usage 和 Limits 标签页，以及它的设置" /></a>
</p>

---

## 安装

```bash
opencode plugin add @slkiser/opencode-quota
```

重启 OpenCode，输入 `/quota` 查看限额。在 TUI 中，点击标签页或按 `Tab` 切换视图，按 `Esc` 关闭。

> [!IMPORTANT]
> **OpenCode 2.x（`2.0.28+`）** 使用 v6（`@latest`）。终端命令还需要 Node.js `22.13+` 或 `23.4+`。
>
> **OpenCode 1.x** 需要 v4。请改为运行 `npx @slkiser/opencode-quota@4 init`，详见 [OpenCode 1 的 README](https://github.com/slkiser/opencode-quota/blob/release/4.x/README.md)。

<details>
<summary>通过 <code>opencode.json</code> 手动安装</summary>

将插件添加到 `opencode.json` 或 `opencode.jsonc`，保留已有插件。把配置文件放在 `~/.config/opencode` 中对所有项目生效，放在项目文件夹中则只对该项目生效。

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugin": ["@slkiser/opencode-quota"],
}
```

一条配置即可同时加载服务端和 TUI。

</details>

## 功能

- **TUI** — 侧边栏面板、消息框下方或上方的状态行、通知和 `/quota` 窗口。
- **Desktop** （实验性，OpenCode `2.6.0+`）— 在侧边面板、标题栏、输入框、底部状态条和通知中查看限额。还可以查看每日用量并修改设置。
- **Web** — `/quota`、`/quota_usage` 和 `/quota_status` 会在聊天中发布报告。AI 看不到这些报告。
- **终端** — 即使 OpenCode 已关闭，也能查看配额。

Quota 还为脚本和状态栏提供 [JSON 输出、导出文件和指标](../external-integration.md)。

## 命令

| 命令 | TUI 窗口标签页 | Desktop 和 Web 聊天报告 |
| --- | --- | --- |
| `/quota` | Limits | 限额和最近 7 天的用量 |
| `/quota_usage [range]` | Usage | Token 用量和 API 费用 |
| `/quota_status` | Plugin | 登录状态、提供商、价格和配置提示 |
| `/quota_settings` | Settings | 仅限 TUI |

**Desktop** — 在命令面板中选择 **Quota** 打开 **Limits**，或选择 **Quota Usage** 打开 **Cost**。可切换到 **Tokens**，按提供商、时间范围或会话筛选，选择模型查看详情。<br>
**Web** — 仅在聊天中显示报告。在 Desktop 和 Web 中，斜杠命令会发布报告，不会触发 AI 回复。

**用量范围** — `today`（默认）、`24h`、`7d`、`30d`、`90d`、`all`、`session`（含子代理）或 `between YYYY-MM-DD YYYY-MM-DD`。

历史用量优先采用当前项目的 OpenCode 价格。详见[自定义价格和已连接提供商的价格](../configuration.md)。

### 终端

无论 OpenCode 是否运行，都可以使用以下命令：

```bash
npx @slkiser/opencode-quota@latest show
npx @slkiser/opencode-quota@latest status
```

`show` 显示配额，`status` 检查配置。两者都支持 `--provider <id>` 和 `--json`。`show --json` 还支持 `--threshold <pct>`，用于在剩余配额不足时发出警报。

详见[终端命令的区别](../troubleshooting.md#terminal-commands)。

## 设置

在 TUI 中输入 `/quota_settings`，或在 Rune Desktop 中选择 **Settings → Quota**（**Quota Settings**），即可在 1:1 预览中自定义侧边栏的展开和折叠视图、状态行和通知。拖动侧边栏中的提供商、行和分隔线，实时预览配色，还能模拟警告、配额不足和错误。

在 TUI 中，前往 **Plugin → Settings menu** 并选择 **Classic**，即可恢复原来的 **Layout** 和 **Colors** 选项卡。

Quota 会将设置保存到 OpenCode 配置文件夹中的 `opencode-quota/settings.jsonc`，并保留注释。要设置自定义提供商、Claude CLI 路径或导出路径，请直接编辑该文件。

在 `sidebar.providerOrder` 中加入 `"---"` 即可插入分隔线。进度条默认为方头（`blocks`），将 `layout.bar` 改为 `rounded-blocks` 或 `rounded-shades` 即可切换为圆头。终端需使用含圆头字形的 Nerd Font 或打过 Powerline 补丁的字体。 [设置、默认值及其在 TUI 和 Desktop 中的位置](../configuration.md)

## 提供商

用 `/connect` 登录后，提供商就会出现。在 `/quota_settings` → **Providers** 中开启或关闭各个提供商。

<details>
<summary>支持的 25 个提供商、套餐和配置说明</summary>

<table>
<tr>
<td valign="top">

| 美国 | 套餐 |
| --- | --- |
| [Anthropic (Claude)](../providers.md#anthropic-claude)\* | 个人 · 企业 |
| [Claude API](../providers.md#claude-api)\* | 个人 · 企业 |
| Command Code | 个人 · 企业 |
| [Cursor](../providers.md#cursor)\* | 个人 · 企业 |
| [Gemini CLI](../providers.md#gemini-cli)\* | 企业 |
| GitHub Copilot | 个人 · [企业](../providers.md#github-copilot)\* |
| [Google AGY](../providers.md#google-agy-quick-setup)\* | 个人 · 企业 |
| [Google AGY (ACP)](../providers.md#google-agy-acp)\* | 个人 · 企业 |
| Google AI Plan | 个人 |
| Ollama Cloud | 个人 |
| OpenAI | 个人 · 企业 |
| OpenCode Go | 个人 |
| OpenCode Zen | 个人 · 企业 |
| OpenRouter | 个人 · 企业 |
| xAI | 个人 · 企业 |

</td>
<td valign="top">

| 中国 | 套餐 |
| --- | --- |
| [Alibaba Coding Plan](../providers.md#alibaba-coding-plan)\* | 个人 |
| [Alibaba Token Plan](../providers.md#alibaba-token-plan)\* | 个人 · 企业 |
| DeepSeek | 个人 |
| Kimi Code | 个人 · 企业 |
| Kimi Code (CN) | 个人 · 企业 |
| MiniMax Token Plan | 个人 · 企业 |
| MiniMax Token Plan (CN) | 个人 · 企业 |
| [Xiaomi MiMo](../providers.md#xiaomi-mimo)\* | 个人 |
| Z.ai Coding Plan | 个人 · 企业 |
| Zhipu Coding Plan | 个人 · 企业 |

</td>
</tr>
</table>

\* 标有星号的提供商或套餐请按链接中的说明配置。其余的登录后即可使用。

- **ChatGPT** — 在 OpenCode 中使用 Codex 登录。如果使用 **Sign in with ChatGPT**，请[启用 Codex CLI 配额](../providers.md#openai-and-xai)。
- **Gemini** — Gemini CLI 仅支持 Gemini Code Assist Standard 或 Enterprise 组织账号。个人 Google 账号请使用 Google AGY 或 Google AI Plan。
- **中国提供商的企业套餐** — 只显示你自己 API 密钥的用量。Alibaba Token Plan 为每个席位显示一行 Credits。
- **API 密钥** — Quota 从 OpenCode 或[环境变量](../providers.md#api-keys)读取密钥。

[各提供商报告的内容](../providers.md#pre-configured-providers)

</details>

### 自定义提供商

通过配额 API 或本地估算跟踪其他提供商。[让代理添加自定义提供商](../providers.md#custom-providers)，然后在 `/quota_settings` → **Providers** 中启用。自定义提供商默认关闭。

### 外部来源

配套插件、账号轮换工具和脚本可将 JSON 文件写入与 `snapshot-v6.json` 同级的 `sources/` 文件夹。OpenCode Quota 会自动显示配额。详见[来源格式](../external-integration.md#publish-quota-from-a-plugin-or-tool)。

## 更新

```bash
opencode plugin update
```

重启 OpenCode。从 4.x 或 5.x 升级时，设置会在首次启动时自动转换。旧的 `/tokens_*` 命令仍然可用。

[更新指南](../updating.md)

## 故障排查

运行 `/quota_status` 检查登录状态、提供商和价格。若 OpenCode 已关闭，请运行 `npx @slkiser/opencode-quota@latest status`。

| 问题 | 检查方法 |
| --- | --- |
| 找不到提供商 | 在 OpenCode 2 中使用 `/connect` 重新登录。 |
| Cursor 或 Google 配套插件 | 在 `opencode.json` 中将其列在 `@slkiser/opencode-quota` **之前**。 |
| 找不到 `claude` 或 `bl` | 检查[服务环境](../troubleshooting.md#service-environment)。 |
| `/quota_usage` 为空 | 先启动 OpenCode 并使用一个模型。 |
| Desktop 中没有 Quota 界面 | 使用 OpenCode `2.6.0+` 并在 **Settings → Extensions → Plugins** 中启用 Quota。Web 没有插件界面。 |

[更多故障排查方法](../troubleshooting.md)

## 参考

[配置](../configuration.md) · [提供商](../providers.md) · [故障排查](../troubleshooting.md) · [外部集成](../external-integration.md) · [更新](../updating.md)

[OpenCode 文档](https://opencode.ai/docs/) · [OpenCode 配置](https://opencode.ai/docs/config/) · [OpenCode 插件](https://opencode.ai/docs/plugins/) · [OpenCode TUI](https://opencode.ai/docs/tui/) · [models.dev 价格数据](https://models.dev/) · [Node.js 下载](https://nodejs.org/en/download)

## 贡献者

感谢每一位为 OpenCode Quota 做出贡献的人。

<a href="https://github.com/slkiser/opencode-quota/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=slkiser/opencode-quota" />
</a>

## 许可证

MIT。OpenCode Quota 并非由 OpenCode 团队开发，与 OpenCode 或上面列出的任何提供商均无关联。
