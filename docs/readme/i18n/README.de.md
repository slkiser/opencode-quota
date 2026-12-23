<p align="center">
  <a href="https://github.com/slkiser/opencode-quota">
    <picture>
      <source srcset="https://shawnkiser.com/opencode-quota/opencode-quota-logo-dark.svg" media="(prefers-color-scheme: dark)">
      <source srcset="https://shawnkiser.com/opencode-quota/opencode-quota-logo-light.svg" media="(prefers-color-scheme: light)">
      <img src="https://shawnkiser.com/opencode-quota/opencode-quota-logo-light.svg" alt="OpenCode-Quota-Logo">
    </picture>
  </a>
</p>
<p align="center">Kontingente, Nutzung und Kosten in OpenCode TUI, CLI, Web und Desktop.</p>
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
  <a href="https://github.com/slkiser/opencode-quota"><img src="https://shawnkiser.com/opencode-quota/opencode-quota-hero.webp" alt="OpenCode Quota in OpenCode: die Seitenleiste, die Tabs Usage und Limits des Quota-Fensters und seine Einstellungen" /></a>
</p>

---

## Installation

```bash
opencode plugin add @slkiser/opencode-quota
```

Starte OpenCode neu und gib `/quota` ein, um deine Limits zu sehen. Klicke in der TUI auf einen Tab oder drücke `Tab`, um die Ansicht zu wechseln. Mit `Esc` schließt du das Fenster.

> [!IMPORTANT]
> **OpenCode 2.x (`2.0.28+`)** verwendet v6 (`@latest`). Terminalbefehle benötigen zusätzlich Node.js `22.13+` oder `23.4+`.
>
> **OpenCode 1.x** benötigt v4. Führe stattdessen `npx @slkiser/opencode-quota@4 init` aus. Siehe [README für OpenCode 1](https://github.com/slkiser/opencode-quota/blob/release/4.x/README.md).

<details>
<summary>Manuelle Installation mit <code>opencode.json</code></summary>

Füge das Plugin in `opencode.json` oder `opencode.jsonc` hinzu und behalte vorhandene Plugins bei. Lege die Datei für alle Projekte in `~/.config/opencode` ab oder für ein einzelnes Projekt in dessen Ordner.

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugin": ["@slkiser/opencode-quota"],
}
```

Ein Eintrag lädt sowohl den Server als auch die TUI.

</details>

## Funktionen

- **TUI** — Ein Bereich in der Seitenleiste, eine Statuszeile unter oder über dem Eingabefeld, Benachrichtigungen und das Fenster `/quota`.
- **Desktop** (experimentell, OpenCode `2.6.0+`) — Prüfe Limits im Seitenbereich, in der Titelleiste, am Eingabefeld, in der unteren Leiste und in Benachrichtigungen. Desktop zeigt auch den täglichen Verbrauch und die Einstellungen.
- **Web** — `/quota`, `/quota_usage` und `/quota_status` veröffentlichen Berichte im Chat. Die KI sieht diese Berichte nie.
- **Terminal** — Prüfe dein Kontingent auch bei geschlossenem OpenCode.

Für Skripte und Statusleisten bietet Quota auch [JSON-Ausgabe, eine Exportdatei und Metriken](../external-integration.md).

## Befehle

| Befehl | Tab im TUI-Fenster | Chatbericht in Desktop und Web |
| --- | --- | --- |
| `/quota` | Limits | Limits und Nutzung der letzten 7 Tage |
| `/quota_usage [range]` | Usage | Token und API-Kosten |
| `/quota_status` | Plugin | Anmeldungen, Anbieter, Preise und Hinweise zur Einrichtung |
| `/quota_settings` | Settings | Nur in der TUI |

**Desktop** — Öffne in der Befehlspalette **Quota** für **Limits** oder **Quota Usage** für **Cost**. Wechsle zu **Tokens**, filtere nach Anbieter, Zeitraum oder Sitzung und wähle ein Modell für Details.<br>
**Web** — Nur Berichte im Chat. In Desktop und Web zeigen Slash-Befehle Berichte im Chat an, ohne eine KI-Antwort auszulösen.

**Zeiträume** — `today` (Standard), `24h`, `7d`, `30d`, `90d`, `all`, `session` (einschließlich Subagenten) oder `between YYYY-MM-DD YYYY-MM-DD`.

Für den Nutzungsverlauf haben die OpenCode-Preise deines Projekts Vorrang. Siehe [eigene Preise und Preise verbundener Anbieter](../configuration.md).

### Terminal

Bei geöffnetem oder geschlossenem OpenCode:

```bash
npx @slkiser/opencode-quota@latest show
npx @slkiser/opencode-quota@latest status
```

`show` zeigt dein Kontingent. `status` prüft deine Einrichtung. Beide akzeptieren `--provider <id>` und `--json`. Für Warnungen bei niedrigem Restkontingent unterstützt `show --json` zusätzlich `--threshold <pct>`.

Siehe [Unterschiede zwischen den Terminalbefehlen](../troubleshooting.md#terminal-commands).

## Einstellungen

Öffne in der TUI `/quota_settings` oder in Rune Desktop **Settings → Quota** (**Quota Settings**). In der 1:1-Vorschau kannst du die offene und eingeklappte Seitenleiste, die Statuszeile und Benachrichtigungen anpassen. Verschiebe Anbieter, Zeilen und Trennlinien in der Seitenleiste per Drag-and-drop, sieh Farbänderungen sofort und simuliere Warnungen, knappes Kontingent oder Fehler.

Wähle in der TUI unter **Plugin → Settings menu** die Option **Classic**, um die Tabs **Layout** und **Colors** wieder anzuzeigen.

Quota speichert die Einstellungen unter `opencode-quota/settings.jsonc` im Konfigurationsordner von OpenCode und behält deine Kommentare bei. Eigene Anbieter, den Pfad zur Claude CLI und den Exportpfad legst du direkt in der Datei fest.

Mit `"---"` in `sidebar.providerOrder` fügst du eine Trennlinie ein. Für runde Balkenenden stellst du `layout.bar` von `blocks` (Standard, eckig) auf `rounded-blocks` oder `rounded-shades`. Im Terminal brauchst du dafür einen Nerd Font oder eine für Powerline angepasste Schrift mit abgerundeten Zeichen. [Einstellungen, Standardwerte und ihre Position in TUI und Desktop](../configuration.md)

## Anbieter

Melde dich mit `/connect` an, und der Anbieter erscheint. Schalte Anbieter in `/quota_settings` → **Providers** ein oder aus.

<details>
<summary>25 unterstützte Anbieter, Tarife und Einrichtungshinweise</summary>

<table>
<tr>
<td valign="top">

| USA | Tarife |
| --- | --- |
| [Anthropic (Claude)](../providers.md#anthropic-claude)\* | Privat · Business |
| [Claude API](../providers.md#claude-api)\* | Privat · Business |
| Command Code | Privat · Business |
| [Cursor](../providers.md#cursor)\* | Privat · Business |
| [Gemini CLI](../providers.md#gemini-cli)\* | Business |
| GitHub Copilot | Privat · [Business](../providers.md#github-copilot)\* |
| [Google AGY](../providers.md#google-agy-quick-setup)\* | Privat · Business |
| [Google AGY (ACP)](../providers.md#google-agy-acp)\* | Privat · Business |
| Google AI Plan | Privat |
| Ollama Cloud | Privat |
| OpenAI | Privat · Business |
| OpenCode Go | Privat |
| OpenCode Zen | Privat · Business |
| OpenRouter | Privat · Business |
| xAI | Privat · Business |

</td>
<td valign="top">

| China | Tarife |
| --- | --- |
| [Alibaba Coding Plan](../providers.md#alibaba-coding-plan)\* | Privat |
| [Alibaba Token Plan](../providers.md#alibaba-token-plan)\* | Privat · Business |
| DeepSeek | Privat |
| Kimi Code | Privat · Business |
| Kimi Code (CN) | Privat · Business |
| MiniMax Token Plan | Privat · Business |
| MiniMax Token Plan (CN) | Privat · Business |
| [Xiaomi MiMo](../providers.md#xiaomi-mimo)\* | Privat |
| Z.ai Coding Plan | Privat · Business |
| Zhipu Coding Plan | Privat · Business |

</td>
</tr>
</table>

\* Folge bei markierten Anbietern oder Tarifen der verlinkten Anleitung. Bei den übrigen genügt die Anmeldung.

- **ChatGPT** — Melde dich in OpenCode mit Codex an. Wenn du **Sign in with ChatGPT** verwendest, [aktiviere das Kontingent der Codex CLI](../providers.md#openai-and-xai).
- **Gemini** — Gemini CLI funktioniert nur mit Organisationskonten für Gemini Code Assist Standard oder Enterprise. Nutze für private Google-Konten Google AGY oder Google AI Plan.
- **Business-Tarife chinesischer Anbieter** — Du siehst nur die Nutzung deines eigenen API-Schlüssels. Alibaba Token Plan zeigt pro Platz eine Credits-Zeile.
- **API-Schlüssel** — Quota verwendet Schlüssel aus OpenCode oder einer [Umgebungsvariable](../providers.md#api-keys).

[Welche Daten die einzelnen Anbieter melden](../providers.md#pre-configured-providers)

</details>

### Eigene Anbieter

Verfolge einen weiteren Anbieter über seine Kontingent-API oder eine lokale Schätzung. [Bitte deinen Agenten, einen eigenen Anbieter hinzuzufügen](../providers.md#custom-providers), und aktiviere ihn dann unter `/quota_settings` → **Providers**. Eigene Anbieter sind anfangs deaktiviert.

### Externe Quellen

Begleitplugins, Tools zum Kontowechsel und Skripte können eine JSON-Datei im Ordner `sources/` neben `snapshot-v6.json` ablegen. OpenCode Quota zeigt das Kontingent automatisch an. Siehe [Quellformat](../external-integration.md#publish-quota-from-a-plugin-or-tool).

## Aktualisieren

```bash
opencode plugin update
```

Starte OpenCode neu. Beim Wechsel von 4.x oder 5.x werden deine Einstellungen beim ersten Start automatisch umgewandelt. Die alten `/tokens_*`-Befehle funktionieren weiterhin.

[Anleitung zum Aktualisieren](../updating.md)

## Fehlerbehebung

Prüfe mit `/quota_status` deine Anmeldungen, Anbieter und Preise. Ist OpenCode geschlossen, führe `npx @slkiser/opencode-quota@latest status` aus.

| Problem | Was du prüfen kannst |
| --- | --- |
| Anbieter fehlt | Melde dich in OpenCode 2 mit `/connect` erneut an. |
| Begleitplugin für Cursor oder Google | Trage es in `opencode.json` **vor** `@slkiser/opencode-quota` ein. |
| `claude` oder `bl` nicht gefunden | Prüfe die [Dienstumgebung](../troubleshooting.md#service-environment). |
| `/quota_usage` ist leer | Starte zuerst OpenCode und verwende ein Modell. |
| Quota-Oberfläche in Desktop fehlt | Verwende OpenCode `2.6.0+` und aktiviere Quota unter **Settings → Extensions → Plugins**. Web hat keine Plugin-Oberfläche. |

[Weitere Lösungen](../troubleshooting.md)

## Referenz

[Konfiguration](../configuration.md) · [Anbieter](../providers.md) · [Fehlerbehebung](../troubleshooting.md) · [Externe Integration](../external-integration.md) · [Aktualisieren](../updating.md)

[OpenCode-Doku](https://opencode.ai/docs/) · [OpenCode-Konfiguration](https://opencode.ai/docs/config/) · [OpenCode-Plugins](https://opencode.ai/docs/plugins/) · [OpenCode-TUI](https://opencode.ai/docs/tui/) · [models.dev-Preisdaten](https://models.dev/) · [Node.js-Downloads](https://nodejs.org/en/download)

## Mitwirkende

Danke an alle, die zu OpenCode Quota beigetragen haben.

<a href="https://github.com/slkiser/opencode-quota/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=slkiser/opencode-quota" />
</a>

## Lizenz

MIT. OpenCode Quota wird nicht vom OpenCode-Team entwickelt und ist weder mit OpenCode noch mit einem der oben genannten Anbieter verbunden.
