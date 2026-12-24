<p align="center">
  <a href="https://github.com/slkiser/opencode-quota">
    <picture>
      <source srcset="https://shawnkiser.com/opencode-quota/opencode-quota-logo-dark.svg" media="(prefers-color-scheme: dark)">
      <source srcset="https://shawnkiser.com/opencode-quota/opencode-quota-logo-light.svg" media="(prefers-color-scheme: light)">
      <img src="https://shawnkiser.com/opencode-quota/opencode-quota-logo-light.svg" alt="OpenCode Quota 標誌">
    </picture>
  </a>
</p>
<p align="center">在 OpenCode 的 TUI、CLI、Web 和 Desktop 中查看配額、用量和費用。</p>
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
  <a href="https://github.com/slkiser/opencode-quota"><img src="https://shawnkiser.com/opencode-quota/opencode-quota-hero.webp" alt="OpenCode 中的 OpenCode Quota：側邊欄、配額視窗的 Usage 和 Limits 分頁，以及它的設定" /></a>
</p>

---

## 安裝

```bash
opencode plugin add @slkiser/opencode-quota
```

重新啟動 OpenCode，輸入 `/quota` 查看限額。在 TUI 中，點選分頁或按 `Tab` 切換檢視畫面，按 `Esc` 關閉。

> [!IMPORTANT]
> **OpenCode 2.x（`2.0.28+`）** 使用 v6（`@latest`）。終端機指令還需要 Node.js `22.13+` 或 `23.4+`。
>
> **OpenCode 1.x** 需要 v4。請改為執行 `npx @slkiser/opencode-quota@4 init`，詳見 [OpenCode 1 的 README](https://github.com/slkiser/opencode-quota/blob/release/4.x/README.md)。

<details>
<summary>透過 <code>opencode.json</code> 手動安裝</summary>

將外掛加入 `opencode.json` 或 `opencode.jsonc`，並保留現有外掛。將設定檔放在 `~/.config/opencode` 即可套用至所有專案，放在專案資料夾則只套用至該專案。

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugin": ["@slkiser/opencode-quota"],
}
```

一筆設定即可同時載入伺服器和 TUI。

</details>

## 功能

- **TUI** — 側邊欄面板、訊息輸入框下方或上方的狀態列、通知和 `/quota` 視窗。
- **Desktop** （實驗性，OpenCode `2.6.0+`）— 在側邊面板、標題列、輸入框、底部狀態列和通知中查看額度上限。也可以查看每日用量並修改設定。
- **Web** — `/quota`、`/quota_usage` 和 `/quota_status` 會在聊天中貼出報告。AI 看不到這些報告。
- **終端機** — 即使已關閉 OpenCode，也能查看配額。

Quota 也為指令碼和狀態列提供 [JSON 輸出、匯出檔案和指標](../external-integration.md)。

## 指令

| 指令 | TUI 視窗分頁 | Desktop 和 Web 聊天報告 |
| --- | --- | --- |
| `/quota` | Limits | 限額和最近 7 天的用量 |
| `/quota_usage [range]` | Usage | Token 用量和 API 費用 |
| `/quota_status` | Plugin | 登入狀態、供應商、價格和設定提示 |
| `/quota_settings` | Settings | 僅限 TUI |

**Desktop** — 在指令面板中選擇 **Quota** 開啟 **Limits**，或選擇 **Quota Usage** 開啟 **Cost**。可切換到 **Tokens**，依供應商、時間範圍或工作階段篩選，選擇模型查看詳細資料。<br>
**Web** — 僅在聊天中顯示報告。在 Desktop 和 Web 中，斜線指令會貼出報告，不會觸發 AI 回覆。

**用量範圍** — `today`（預設）、`24h`、`7d`、`30d`、`90d`、`all`、`session`（含子代理）或 `between YYYY-MM-DD YYYY-MM-DD`。

歷史用量優先採用目前專案的 OpenCode 價格。詳見[自訂價格和已連線供應商的價格](../configuration.md)。

### 終端機

無論 OpenCode 是否開啟，都可以使用以下指令：

```bash
npx @slkiser/opencode-quota@latest show
npx @slkiser/opencode-quota@latest status
```

`show` 顯示配額，`status` 檢查設定。兩者都支援 `--provider <id>` 和 `--json`。`show --json` 還支援 `--threshold <pct>`，可在剩餘配額不足時發出警示。

詳見[終端機指令的差異](../troubleshooting.md#terminal-commands)。

## 設定

在 TUI 中輸入 `/quota_settings`，或在 Rune Desktop 中選取 **Settings → Quota**（**Quota Settings**），即可在 1:1 預覽中自訂側邊欄展開和收合時的外觀、狀態列與通知。拖曳側邊欄中的供應商、資料列和分隔線，即時預覽配色，還能模擬警告、配額不足和錯誤。

在 TUI 中，前往 **Plugin → Settings menu** 並選取 **Classic**，即可恢復原本的 **Layout** 和 **Colors** 分頁。

Quota 會將設定儲存到 OpenCode 設定資料夾中的 `opencode-quota/settings.jsonc`，並保留註解。若要設定自訂供應商、Claude CLI 路徑或匯出路徑，請直接編輯該檔案。

在 `sidebar.providerOrder` 中加入 `"---"` 即可插入分隔線。進度條預設為方頭（`blocks`），將 `layout.bar` 改為 `rounded-blocks` 或 `rounded-shades` 即可切換為圓頭。終端機需使用含圓頭字形的 Nerd Font 或套用 Powerline 修補程式的字型。 [設定、預設值及其在 TUI 和 Desktop 中的位置](../configuration.md)

## 供應商

用 `/connect` 登入後，供應商就會出現。在 `/quota_settings` → **Providers** 中開啟或關閉各個供應商。

<details>
<summary>支援的 25 家供應商、方案和設定說明</summary>

<table>
<tr>
<td valign="top">

| 美國 | 方案 |
| --- | --- |
| [Anthropic (Claude)](../providers.md#anthropic-claude)\* | 個人 · 企業 |
| [Claude API](../providers.md#claude-api)\* | 個人 · 企業 |
| Command Code | 個人 · 企業 |
| [Cursor](../providers.md#cursor)\* | 個人 · 企業 |
| [Gemini CLI](../providers.md#gemini-cli)\* | 企業 |
| GitHub Copilot | 個人 · [企業](../providers.md#github-copilot)\* |
| [Google AGY](../providers.md#google-agy-quick-setup)\* | 個人 · 企業 |
| [Google AGY (ACP)](../providers.md#google-agy-acp)\* | 個人 · 企業 |
| Google AI Plan | 個人 |
| Ollama Cloud | 個人 |
| OpenAI | 個人 · 企業 |
| OpenCode Go | 個人 |
| OpenCode Zen | 個人 · 企業 |
| OpenRouter | 個人 · 企業 |
| xAI | 個人 · 企業 |

</td>
<td valign="top">

| 中國 | 方案 |
| --- | --- |
| [Alibaba Coding Plan](../providers.md#alibaba-coding-plan)\* | 個人 |
| [Alibaba Token Plan](../providers.md#alibaba-token-plan)\* | 個人 · 企業 |
| DeepSeek | 個人 |
| Kimi Code | 個人 · 企業 |
| Kimi Code (CN) | 個人 · 企業 |
| MiniMax Token Plan | 個人 · 企業 |
| MiniMax Token Plan (CN) | 個人 · 企業 |
| [Xiaomi MiMo](../providers.md#xiaomi-mimo)\* | 個人 |
| Z.ai Coding Plan | 個人 · 企業 |
| Zhipu Coding Plan | 個人 · 企業 |

</td>
</tr>
</table>

\* 標有星號的供應商或方案請依連結中的說明設定。其餘的登入後即可使用。

- **ChatGPT** — 在 OpenCode 中使用 Codex 登入。若使用 **Sign in with ChatGPT**，請[啟用 Codex CLI 配額](../providers.md#openai-and-xai)。
- **Gemini** — Gemini CLI 僅支援 Gemini Code Assist Standard 或 Enterprise 組織帳號。個人 Google 帳號請使用 Google AGY 或 Google AI Plan。
- **中國供應商的企業方案** — 只顯示你自己 API 金鑰的用量。Alibaba Token Plan 會為每個席位顯示一列 Credits。
- **API 金鑰** — Quota 從 OpenCode 或[環境變數](../providers.md#api-keys)讀取金鑰。

[各供應商回報的內容](../providers.md#pre-configured-providers)

</details>

### 自訂供應商

透過配額 API 或本機估算追蹤其他供應商。[請代理新增自訂供應商](../providers.md#custom-providers)，再到 `/quota_settings` → **Providers** 中啟用。自訂供應商預設為關閉。

### 外部來源

搭配使用的外掛、帳號輪替工具和指令碼可將 JSON 檔案寫入與 `snapshot-v6.json` 同一層的 `sources/` 資料夾。OpenCode Quota 會自動顯示配額。詳見[來源格式](../external-integration.md#publish-quota-from-a-plugin-or-tool)。

## 更新

```bash
opencode plugin update
```

重新啟動 OpenCode。從 4.x 或 5.x 升級時，設定會在首次啟動時自動轉換。舊的 `/tokens_*` 指令仍然可用。

[更新指南](../updating.md)

## 疑難排解

執行 `/quota_status` 檢查登入狀態、供應商和價格。若已關閉 OpenCode，請執行 `npx @slkiser/opencode-quota@latest status`。

| 問題 | 檢查方式 |
| --- | --- |
| 找不到供應商 | 在 OpenCode 2 中使用 `/connect` 重新登入。 |
| Cursor 或 Google 搭配使用的外掛 | 在 `opencode.json` 中將外掛列在 `@slkiser/opencode-quota` **之前**。 |
| 找不到 `claude` 或 `bl` | 檢查[服務環境](../troubleshooting.md#service-environment)。 |
| `/quota_usage` 為空 | 先啟動 OpenCode 並使用一個模型。 |
| Desktop 中沒有 Quota 介面 | 使用 OpenCode `2.6.0+` 並在 **Settings → Extensions → Plugins** 中啟用 Quota。Web 沒有外掛介面。 |

[更多疑難排解方法](../troubleshooting.md)

## 參考資料

[組態](../configuration.md) · [供應商](../providers.md) · [疑難排解](../troubleshooting.md) · [外部整合](../external-integration.md) · [更新](../updating.md)

[OpenCode 文件](https://opencode.ai/docs/) · [OpenCode 組態](https://opencode.ai/docs/config/) · [OpenCode 外掛](https://opencode.ai/docs/plugins/) · [OpenCode TUI](https://opencode.ai/docs/tui/) · [models.dev 價格資料](https://models.dev/) · [Node.js 下載](https://nodejs.org/en/download)

## 貢獻者

感謝每一位為 OpenCode Quota 做出貢獻的人。

<a href="https://github.com/slkiser/opencode-quota/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=slkiser/opencode-quota" />
</a>

## 授權條款

MIT。OpenCode Quota 並非由 OpenCode 團隊開發，與 OpenCode 或上方列出的任何供應商皆無關聯。
