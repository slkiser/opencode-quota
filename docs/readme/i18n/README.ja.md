<p align="center">
  <a href="https://github.com/slkiser/opencode-quota">
    <picture>
      <source srcset="https://shawnkiser.com/opencode-quota/opencode-quota-logo-dark.svg" media="(prefers-color-scheme: dark)">
      <source srcset="https://shawnkiser.com/opencode-quota/opencode-quota-logo-light.svg" media="(prefers-color-scheme: light)">
      <img src="https://shawnkiser.com/opencode-quota/opencode-quota-logo-light.svg" alt="OpenCode Quota のロゴ">
    </picture>
  </a>
</p>
<p align="center">OpenCode の TUI と Desktop で、クォータ、使用量、コストを確認できます。</p>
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

OpenCode を再起動して `/quota` と入力します。上限を表示するウィンドウが開きます。Usage（使用量）、Limits（上限）、Plugin（プラグイン）、または Settings（設定）内のタブをクリックするか、`tab` を押してタブを切り替えます。閉じるには、クリックするか `esc` を押します。

> [!IMPORTANT]
> OpenCode 2.x（`2.0.28+`）には v6（`@latest`）をお使いください。v4.x（`@4`）は OpenCode 1.x 専用です。ターミナルのコマンドには Node.js `22.13+` または `23.4+` も必要です。

> [!NOTE]
> まだ OpenCode 1 を使っている場合は、代わりに `npx @slkiser/opencode-quota@4 init` を実行し、[OpenCode 1 の README](https://github.com/slkiser/opencode-quota/blob/release/4.x/README.md) も参照してください。

<details>
<summary><code>opencode.json</code> を自分で編集する</summary>

`opencode.jsonc` または `opencode.json` にプラグインを追加します。ほかのプラグインはそのまま残してください。`~/.config/opencode` に書けばすべてのプロジェクトで、プロジェクトのフォルダーに書けばそのプロジェクトだけで動きます。この 1 つのエントリーで、サーバーと TUI の両方が読み込まれます：

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugin": ["@slkiser/opencode-quota"],
}
```

</details>

## 主な機能

- **TUI：** `/quota` ウィンドウ、サイドバーのパネル、ステータスライン、トースト。
- **Desktop（実験的、OpenCode `2.2.0+`）：** サイドタブ、ピル、下部のストリップ、トースト、使用量ウィンドウ（**Quota** コマンド）、設定ページ。オフにするには **Settings → Extensions → Plugins** を開きます。
  <details>
  <summary>各設定が TUI と Desktop で表示される場所</summary>
  <table>
  <tr><th>設定グループ</th><th>TUI</th><th>Desktop</th></tr>
  <tr><td><code>sidebar</code></td><td>サイドバーの Quota パネル</td><td>Quota サイドタブ</td></tr>
  <tr><td><code>collapsed</code></td><td>プロバイダーごとに 1 行へ折りたたんだサイドバーパネル</td><td>タイトルバーのピル、および折りたたんだときの Quota サイドタブ</td></tr>
  <tr><td><code>statusLine</code></td><td>入力欄の下の行</td><td>ウィンドウ下部のストリップ、および入力欄の上のピル</td></tr>
  <tr><td><code>toast</code></td><td>バー付きのトースト</td><td>Quota サイドタブと同じ行とバーのトースト（リセット通知は 1 文）</td></tr>
  </table>
  <p><b>補足：</b>TUI では、サイドバーにクォータが表示されている間、ステータスラインは非表示になります。<b>Next to the sidebar</b>（<code>statusLine.withSidebar</code>）をオンにすると表示されます。Desktop では、ストリップはデフォルトで Quota サイドタブの横にも表示されます。<b>Next to the side panel</b>（<code>statusLine.withSidePanel</code>）でこれをオフにできます。<code>statusLine.composerPill: false</code>（<b>Pill above the message box</b>）にすると、Desktop ではピルだけが非表示になります。</p>
  </details>
- **Web：** `/quota`、`/quota_usage`、`/quota_status` はチャットにレポートを投稿します。AI がそれを見ることはありません。
- **ターミナル：** `npx @slkiser/opencode-quota@latest show`。OpenCode を閉じていても使えます。
- **スクリプトとステータスバー：** JSON、エクスポートファイル、メトリクス（[方法](../external-integration.md)）。
- **設定は即座に反映**され、開いているすべての OpenCode に適用されます。

## コマンド

| コマンド | 表示内容 |
| --- | --- |
| `/quota` | 上限。Web と Desktop では、上限と直近 7 日間の使用量を並べて表示 |
| `/quota_usage [range]` | トークンと API コスト：`today`（デフォルト）、`24h`、`7d`、`30d`、`90d`、`all`、`session`（サブエージェントを含む）、`between`（2 つの日付の間） |
| `/quota_status` | セットアップの確認：ログイン、プロバイダー、料金、お知らせ |
| `/quota_settings` | 設定タブ（TUI のみ） |

例：`/quota_usage 30d` や `/quota_usage between 2026-09-01 2026-09-25`。ターミナルでは、OpenCode が開いていてもいなくても、`npx @slkiser/opencode-quota@latest show` でクォータを表示し、`npx @slkiser/opencode-quota@latest status` でセットアップを確認できます（[2 つの違い](../troubleshooting.md#terminal-commands)）。`--help` を付けると、すべてのオプションを確認できます。

使用量レポートでは、表示する履歴全体に、現在のプロジェクトのローカル OpenCode 設定（`opencode.json` または `opencode.jsonc` の `providers.<provider>.models.<model>.cost`）の料金を優先して適用します。キャッシュ料金、無料の設定、コンテキスト長に応じた段階料金に対応します。Cursor の見積もりとローカル予算には引き続き自動取得した料金を使います。

他のプロバイダーも含めるには、TUI の **Providers → Token prices** で **Connected provider prices** を有効にします。Quota は models.dev の公開カタログとローカルで照合します。

## 設定

- 設定は `/quota_settings`（TUI）または Desktop の設定内の Quota ページで変更できます。どちらも OpenCode の設定フォルダー内の `opencode-quota/settings.jsonc` に保存し、コメントはそのまま残します。
- カスタムプロバイダー、Claude CLI のパス、エクスポート先のパスはファイルでのみ設定できます。
- バーの `┃` は、リセットまで均等に使った場合の位置を示します。**Even-use mark**（`layout.evenUse`）でオフにできます。
- [設定とデフォルト値](../configuration.md)

## プロバイダー

`/connect` でログインすると、そのプロバイダーが表示されます。プロバイダーのオン／オフは `/quota_settings` → **Providers** で切り替えます。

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
| Ollama Cloud | 個人 |
| OpenAI | 個人 · ビジネス |
| OpenCode Go | 個人 |
| OpenCode Zen | 個人 · ビジネス |
| OpenRouter | 個人 · ビジネス |
| xAI | 個人 · ビジネス |
| [ZenMux](../providers.md#zenmux)\* | 個人 |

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
| Z.ai Coding Plan | 個人 |
| Zhipu Coding Plan | 個人 · ビジネス |

</td>
</tr>
</table>

\* リンク付きの名前は、追加の手順が 1 つ必要です。それ以外はログインするだけで使えます。[各プロバイダーが報告する内容](../providers.md#pre-configured-providers)。

- ChatGPT のクォータを確認するには、OpenCode で Codex にログインします。**Sign in with ChatGPT** を使う場合は、[Codex CLI のクォータを有効にしてください](../providers.md#openai-and-xai)。
- Gemini CLI には Gemini Code Assist Standard または Enterprise のアカウントが必要です。個人の Google アカウントは Google AGY を使ってください。
- 中国のプロバイダーのビジネスプランでは、あなた自身の API キーの使用量だけが表示されます（Alibaba Token Plan：シートごとに Credits 行 1 つ）。
- API キーは OpenCode または[環境変数](../providers.md#api-keys)から取得されます。

### カスタムプロバイダー

ほかのどのプロバイダーでも、そのクォータ API またはローカルでの推定から追跡できます。エージェントにカスタムプロバイダーの追加を頼んでください。オフの状態で保存されるので、`/quota_settings` → **Providers** でオンにします。[コピー＆ペースト用のプロンプト](../providers.md#custom-providers)。

## アップデート

```bash
opencode plugin update
```

OpenCode を再起動します。4.x または 5.x からのアップデートですか？設定は初回起動時に変換され、古い `/tokens_*` コマンドも引き続き使えます。[アップデート](../updating.md)を参照してください。

## トラブルシューティング

1. OpenCode のセッションで `/quota_status` を実行するか、ターミナルで `npx @slkiser/opencode-quota@latest status` を実行します。
2. プロバイダーが表示されない場合は、OpenCode 2 でもう一度ログインしてください。
3. コンパニオンプラグイン（Cursor、Google）を使っている場合は、`opencode.json` でそれを `@slkiser/opencode-quota` より**前**に書いてください。
4. `claude` や `bl` が見つからない場合は、[サービス環境](../troubleshooting.md#service-environment)を参照してください。
5. `/quota_usage` が空の場合は、一度 OpenCode を起動してから、モデルを使ってください。
6. Desktop に Quota の GUI が出ない場合は、OpenCode `2.2.0+` が必要で、**Settings → Extensions → Plugins** のスイッチがオンである必要があります。Web はプラグインの GUI を表示しません。

そのほかの解決方法：[トラブルシューティング](../troubleshooting.md)。

## リファレンス

ガイド：[設定](../configuration.md) · [プロバイダー](../providers.md) · [トラブルシューティング](../troubleshooting.md) · [外部連携](../external-integration.md) · [アップデート](../updating.md)

外部リンク：[OpenCode ドキュメント](https://opencode.ai/docs/) · [OpenCode 設定](https://opencode.ai/docs/config/) · [OpenCode プラグイン](https://opencode.ai/docs/plugins/) · [OpenCode TUI](https://opencode.ai/docs/tui/) · [models.dev の料金データ](https://models.dev/) · [Node.js ダウンロード](https://nodejs.org/en/download)

## コントリビューター

OpenCode Quota に貢献してくださったすべての方に感謝します。

<a href="https://github.com/slkiser/opencode-quota/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=slkiser/opencode-quota" />
</a>

## ライセンス

MIT。OpenCode Quota は OpenCode チームが開発したものではなく、OpenCode や上記のどのプロバイダーとも提携していません。
