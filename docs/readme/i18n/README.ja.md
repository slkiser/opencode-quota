<p align="center">
  <a href="https://github.com/slkiser/opencode-quota">
    <picture>
      <source srcset="https://shawnkiser.com/opencode-quota/opencode-quota-logo-dark.svg" media="(prefers-color-scheme: dark)">
      <source srcset="https://shawnkiser.com/opencode-quota/opencode-quota-logo-light.svg" media="(prefers-color-scheme: light)">
      <img src="https://shawnkiser.com/opencode-quota/opencode-quota-logo-light.svg" alt="OpenCode Quota のロゴ">
    </picture>
  </a>
</p>
<p align="center">OpenCode の TUI、CLI、Web、Desktop でクォータ、使用量、コストを確認できます。</p>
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
  <a href="https://github.com/slkiser/opencode-quota"><img src="https://shawnkiser.com/opencode-quota/opencode-quota-hero.webp" alt="OpenCode で動く OpenCode Quota：サイドバー、クォータウィンドウの Usage タブと Limits タブ、そして設定" /></a>
</p>

---

## インストール

```bash
opencode plugin add @slkiser/opencode-quota
```

OpenCode を再起動し、`/quota` と入力して上限を確認します。TUI ではタブをクリックするか `Tab` キーで表示を切り替え、`Esc` キーで閉じます。

> [!IMPORTANT]
> **OpenCode 2.x（`2.0.28+`）** では v6（`@latest`）を使います。ターミナルのコマンドには Node.js `22.13+` または `23.4+` も必要です。
>
> **OpenCode 1.x** には v4 が必要です。代わりに `npx @slkiser/opencode-quota@4 init` を実行してください。詳しくは [OpenCode 1 の README](https://github.com/slkiser/opencode-quota/blob/release/4.x/README.md) を参照してください。

<details>
<summary><code>opencode.json</code> で手動インストール</summary>

既存のプラグインを残したまま、`opencode.json` または `opencode.jsonc` に追加します。すべてのプロジェクトで使う場合は `~/.config/opencode` に、特定のプロジェクトだけで使う場合はそのプロジェクトのフォルダーに設定ファイルを置きます。

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugin": ["@slkiser/opencode-quota"],
}
```

この 1 項目でサーバーと TUI の両方が読み込まれます。

</details>

## 主な機能

- **TUI** — サイドバーのパネル、メッセージ入力欄の下または上に表示できるステータス行、通知、`/quota` ウィンドウ。
- **Desktop** （試験提供、OpenCode `2.6.0+`）— サイドパネル、タイトルバー、入力欄、下部のバー、通知で上限を確認できます。日別の使用量の確認や設定の変更もできます。
- **Web** — `/quota`、`/quota_usage`、`/quota_status` がチャットにレポートを投稿します。AI には表示されません。
- **ターミナル** — OpenCode を閉じていてもクォータを確認できます。

スクリプトやステータスバー向けに、[JSON 出力、エクスポートファイル、メトリクス](../external-integration.md)も利用できます。

## コマンド

| コマンド | TUI ウィンドウのタブ | Desktop と Web のチャットレポート |
| --- | --- | --- |
| `/quota` | Limits | 上限と直近 7 日間の使用量 |
| `/quota_usage [range]` | Usage | トークン数と API コスト |
| `/quota_status` | Plugin | ログイン状況、プロバイダー、料金、設定に関するお知らせ |
| `/quota_settings` | Settings | TUI のみ |

**Desktop** — コマンドパレットで **Quota** を開くと **Limits**、**Quota Usage** を開くと **Cost** が表示されます。**Tokens** に切り替えたり、プロバイダー、期間、セッションで絞り込んだり、モデルを選んで詳細を確認したりできます。<br>
**Web** — チャットへのレポート投稿のみです。Desktop と Web のどちらでも、スラッシュコマンドでレポートを投稿しても AI は応答しません。

**集計範囲** — `today`（既定）、`24h`、`7d`、`30d`、`90d`、`all`、`session`（サブエージェントを含む）または `between YYYY-MM-DD YYYY-MM-DD`。

使用履歴には現在のプロジェクトの OpenCode 料金が優先されます。[料金の上書きと接続済みプロバイダーの料金](../configuration.md)を参照してください。

### ターミナル

OpenCode を開いていても閉じていても使えます。

```bash
npx @slkiser/opencode-quota@latest show
npx @slkiser/opencode-quota@latest status
```

`show` はクォータを表示し、`status` は設定を確認します。どちらも `--provider <id>` と `--json` を指定できます。`show --json` では `--threshold <pct>` を指定して、クォータの残りが少ないときに警告を出すこともできます。

[ターミナルコマンドの違い](../troubleshooting.md#terminal-commands)を参照してください。

## 設定

TUI では `/quota_settings`、Rune Desktop では **Settings → Quota**（**Quota Settings**）を開くと、実際の表示と同じプレビューで、サイドバーの展開・折りたたみ表示、ステータス行、通知をカスタマイズできます。サイドバーのプロバイダー、行、区切り線をドラッグして並べ替え、色の変更をその場で確認したり、警告、クォータ残量低下、エラーを再現したりできます。

TUI で **Plugin → Settings menu** から **Classic** を選ぶと、従来の **Layout** タブと **Colors** タブに戻せます。

Quota はコメントを残したまま、OpenCode の設定フォルダー内の `opencode-quota/settings.jsonc` に設定を保存します。カスタムプロバイダー、Claude CLI のパス、エクスポート先はファイルを直接編集して設定します。

`sidebar.providerOrder` に `"---"` を加えると区切り線が入ります。バーの両端を丸くするには、`layout.bar` を既定の `blocks`（角形）から `rounded-blocks` または `rounded-shades` に変更します。端末では丸みのあるグリフを含む Nerd Font または Powerline 対応のパッチを適用したフォントが必要です。 [設定、既定値、TUI と Desktop での表示場所](../configuration.md)

## プロバイダー

`/connect` でログインすると、そのプロバイダーが表示されます。プロバイダーのオン／オフは `/quota_settings` → **Providers** で切り替えます。

<details>
<summary>対応する 25 のプロバイダー、プラン、設定方法</summary>

<table>
<tr>
<td valign="top">

| 米国 | プラン |
| --- | --- |
| [Anthropic (Claude)](../providers.md#anthropic-claude)\* | 個人 · ビジネス |
| [Claude API](../providers.md#claude-api)\* | 個人 · ビジネス |
| Command Code | 個人 · ビジネス |
| [Cursor](../providers.md#cursor)\* | 個人 · ビジネス |
| [Gemini CLI](../providers.md#gemini-cli)\* | ビジネス |
| GitHub Copilot | 個人 · [ビジネス](../providers.md#github-copilot)\* |
| [Google AGY](../providers.md#google-agy-quick-setup)\* | 個人 · ビジネス |
| [Google AGY (ACP)](../providers.md#google-agy-acp)\* | 個人 · ビジネス |
| Google AI Plan | 個人 |
| Ollama Cloud | 個人 |
| OpenAI | 個人 · ビジネス |
| OpenCode Go | 個人 |
| OpenCode Zen | 個人 · ビジネス |
| OpenRouter | 個人 · ビジネス |
| xAI | 個人 · ビジネス |

</td>
<td valign="top">

| 中国 | プラン |
| --- | --- |
| [Alibaba Coding Plan](../providers.md#alibaba-coding-plan)\* | 個人 |
| [Alibaba Token Plan](../providers.md#alibaba-token-plan)\* | 個人 · ビジネス |
| DeepSeek | 個人 |
| Kimi Code | 個人 · ビジネス |
| Kimi Code (CN) | 個人 · ビジネス |
| MiniMax Token Plan | 個人 · ビジネス |
| MiniMax Token Plan (CN) | 個人 · ビジネス |
| [Xiaomi MiMo](../providers.md#xiaomi-mimo)\* | 個人 |
| Z.ai Coding Plan | 個人 · ビジネス |
| Zhipu Coding Plan | 個人 · ビジネス |

</td>
</tr>
</table>

\* 星印のあるプロバイダーやプランはリンク先の手順に従って設定してください。ほかはログインするだけで使えます。

- **ChatGPT** — OpenCode で Codex にログインします。**Sign in with ChatGPT** を使う場合は、[Codex CLI のクォータを有効にしてください](../providers.md#openai-and-xai)。
- **Gemini** — Gemini CLI は Gemini Code Assist Standard または Enterprise の組織アカウント専用です。個人の Google アカウントでは Google AGY または Google AI Plan を使ってください。
- **中国のプロバイダーのビジネスプラン** — 自分の API キーの使用量だけが表示されます。Alibaba Token Plan ではシートごとに Credits が 1 行表示されます。
- **API キー** — Quota は OpenCode または[環境変数](../providers.md#api-keys)からキーを取得します。

[各プロバイダーが報告する内容](../providers.md#pre-configured-providers)

</details>

### カスタムプロバイダー

ほかのプロバイダーもクォータ API やローカルの推定値で追跡できます。[エージェントにカスタムプロバイダーの追加を依頼](../providers.md#custom-providers)し、`/quota_settings` → **Providers** で有効にします。初期状態ではオフです。

### 外部ソース

連携プラグイン、アカウント切り替えツール、スクリプトは、`snapshot-v6.json` と同じ階層にある `sources/` に JSON ファイルを保存できます。OpenCode Quota が自動的にクォータを表示します。[ソースの形式](../external-integration.md#publish-quota-from-a-plugin-or-tool)を参照してください。

## アップデート

```bash
opencode plugin update
```

OpenCode を再起動します。4.x または 5.x から更新した場合、初回起動時に設定が自動変換されます。従来の `/tokens_*` コマンドも引き続き使えます。

[アップデートガイド](../updating.md)

## トラブルシューティング

`/quota_status` でログイン状況、プロバイダー、料金を確認します。OpenCode を閉じている場合は `npx @slkiser/opencode-quota@latest status` を実行します。

| 問題 | 確認事項 |
| --- | --- |
| プロバイダーが表示されない | OpenCode 2 の `/connect` で再度ログインします。 |
| Cursor または Google の連携プラグイン | `opencode.json` で `@slkiser/opencode-quota` **より前**に記載します。 |
| `claude` または `bl` が見つからない | [サービスの実行環境](../troubleshooting.md#service-environment)を確認します。 |
| `/quota_usage` が空 | まず OpenCode を起動し、モデルを使います。 |
| Desktop に Quota が表示されない | OpenCode `2.6.0+` を使い、**Settings → Extensions → Plugins** で Quota を有効にします。Web にはプラグイン用の画面がありません。 |

[その他のトラブルシューティング](../troubleshooting.md)

## リファレンス

[設定](../configuration.md) · [プロバイダー](../providers.md) · [トラブルシューティング](../troubleshooting.md) · [外部連携](../external-integration.md) · [アップデート](../updating.md)

[OpenCode ドキュメント](https://opencode.ai/docs/) · [OpenCode 設定](https://opencode.ai/docs/config/) · [OpenCode プラグイン](https://opencode.ai/docs/plugins/) · [OpenCode TUI](https://opencode.ai/docs/tui/) · [models.dev の料金データ](https://models.dev/) · [Node.js ダウンロード](https://nodejs.org/en/download)

## コントリビューター

OpenCode Quota に貢献してくださったすべての方に感謝します。

<a href="https://github.com/slkiser/opencode-quota/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=slkiser/opencode-quota" />
</a>

## ライセンス

MIT。OpenCode Quota は OpenCode チームが開発したものではなく、OpenCode や上記のどのプロバイダーとも提携していません。
