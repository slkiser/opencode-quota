[← Back to README](../../README.md)

# Configuration

Open **Settings → Quota** in OpenCode Desktop or `/quota_settings` in the TUI. Both use the same settings file.

## Where settings live

One global file, `settings.jsonc`:

- `~/.config/opencode/opencode-quota/settings.jsonc` on every OS (`$XDG_CONFIG_HOME/opencode/...` when `XDG_CONFIG_HOME` is set)
- `$OPENCODE_CONFIG_DIR/opencode-quota/settings.jsonc` when `OPENCODE_CONFIG_DIR` is set (it replaces the global folder, like OpenCode 2)

There are no project settings. Comments and trailing commas are allowed. Every key is optional; a missing or invalid value uses its default. `/quota_status` shows the file it reads and any problems in it.

The file holds only the settings you change, so the rest follow their defaults, also when a newer version changes one. Without the file nothing is written; the first Save, Plugin tab switch or agent change creates it. Settings from 4.x or 5.x convert on the first start: see [Updating](updating.md#moving-from-5x).

In the TUI, `/quota_usage`, `/quota`, `/quota_status` and `/quota_settings` open **Usage**, **Limits**, **Plugin** and **Customize** by default. In the **Customize** view, click the sidebar title to switch between expanded and collapsed views. Drag providers, rows and dividers, or select an element to change its settings. **All colors** lists every role. **Simulate** previews warning, low and error states without changing your settings. **Save** keeps the file’s comments, **Discard** drops edits and **Reset** restores the selected surface’s defaults except row names. Changes on **Plugin** save immediately. File edits and saves reach every open TUI within a few seconds.

Three settings are file only: `providers.custom` ([custom providers](providers.md#custom-providers)), `providers.anthropic.binaryPath` and `system.exportPath`. Credentials never go in this file: see [API keys](providers.md#api-keys).

Nest the keys in the file:

```jsonc
{
  "sidebar": { "sessionTokens": false },
  "collapsed": { "window": { "anthropic": "five_hour" } },
  "statusLine": { "window": { "anthropic": "week" } },
  "toast": { "afterReply": "off" },
  "colors": { "good": "green" },
  "layout": { "barWidth": 10 },
  "words": { "percent": "used", "reset": "compact" },
  "providers": { "off": ["openai"], "checking": { "requestTimeoutMs": 12000 } },
  "system": { "exportFile": true },
}
```

## TUI surfaces

- **Sidebar:** the `Quota` panel in a session's sidebar. Click its title to collapse it to one line per provider (**Collapsed**).
- **Status line:** shown when no sidebar panel with quota is on screen. In **Customize → Status line → Position**, choose **Below input** (default) or **Above input** for a full row that can fit more accounts. **Next to sidebar** on its page shows it there too.
- **Toasts:** after compaction, when every provider fails, and after a reply once a shown limit is getting low.

In OpenCode Desktop (`2.6.0+`, experimental), the command palette opens **Quota** on **Limits**, **Quota Usage** on **Cost**, and **Quota Settings** on the settings page. **Cost** and **Tokens** show daily charts and breakdowns by model, provider or day. Choose a date range for all sessions, or count a whole session with or without its subagents. Select a model for its cache hit rate and price per million tokens.

Rune Desktop previews unsaved changes in the side panel, compact rail and bottom strip while **Settings → Quota** is open. Drag items to **Hidden** and select them there to restore them. Select a status item and use **‹ ›** to move it. **Test toast** sends the preview as a plain-text Desktop notification. **Discard** asks for confirmation. **Plugin** switches save immediately. **Providers** lists provider switches and shows where custom providers send requests; **Search providers** filters them by name or ID.

Desktop shows `sidebar` in the Quota side panel, `collapsed` in a titlebar pill (and in the Quota side tab when folded), `statusLine` in a strip at the bottom of the window and a pill above the message box, and `toast` in its notifications. With `statusLine.show: true`, you can hide the strip using `statusLine.strip: false` and keep the composer pill, or hide only the pill using `statusLine.composerPill: false`. The strip also shows while the Quota tab does; `statusLine.withSidePanel: false` hides it then. Web has none of these; there `/quota`, `/quota_usage` and `/quota_status` post a report in the chat.

## All settings

<details>
<summary>Settings by section</summary>

### Sidebar, Collapsed, Status line and Toast

Each section has `show: true`, `runsOut` (`true` for `sidebar` and `toast`, `false` for `collapsed` and `statusLine`), `hidden: []`, `providerOrder: []`, and `rowOrder: {}`. `hidden` lists provider or row ids. `providerOrder` lists provider ids. `rowOrder` maps a provider id to a list of row ids. Unlisted ids follow their normal order.

In `sidebar.providerOrder`, add `"---"` wherever you want a divider in the expanded panel. Use `["---"]` for a line directly below the title, or `["---", "openai", "---", "anthropic"]` for a second line between providers. Adjacent dividers appear as one. A divider appears only if a visible provider follows it.

| Setting | Default | Values |
| --- | --- | --- |
| `sidebar.sessionTokens`, `toast.sessionTokens` | `true` | Show the session tokens line. |
| `sidebar.showPlan`, `statusLine.showPlan` | `true` | Show a subscription plan after an account alias, such as `Work (Plus)`. Off keeps the alias; the Limits tab still shows the plan. |
| `sidebar.resetCredits`, `statusLine.resetCredits` | `"compact"`, `"off"` | TUI: choose `"off"`, `"count"`, `"compact"` (3 · 01-15), `"expiry"` (3 · 2027-01-15), `"countdown"` (3 · 25d), or `"detailed"` (3 · 01-15 08:00) independently. Requires `providers.openai.resetCredits`. Dates use local time. The separator and countdown follow `layout.separator`, `words.reset` and `words.resetDecimals`. |
| `sidebar.names`, `toast.names` | `{}` | Row ids mapped to names. The collapsed sidebar, status line and Limits tab use the sidebar's. |
| `collapsed.window`, `statusLine.window` | `{}` | Provider ids, and `"*"` for all providers, mapped to `lowest`, `rpm`, `hour`, `five_hour`, `session`, `day`, `week`, `month`, `year`, `mcp`, or `code_review`. A provider's own entry wins over `"*"`. Missing means lowest left. |
| `statusLine.position` | `"below"` | TUI sessions only. `"below"` shares the footer with the folder name. `"above"` uses a separate row above the input. Home and Desktop keep their own layouts. |
| `statusLine.withSidebar` | `false` | The terminal's: also show the status line while a sidebar panel shows quota. |
| `statusLine.strip` | `true` | Desktop's: allow the bottom strip in sessions and on Home. `false` hides it everywhere while keeping the composer pill available. |
| `statusLine.withSidePanel` | `true` | Desktop's: also show the bottom strip while the Quota tab shows in the side panel. `false` hides it then. |
| `statusLine.composerPill` | `true` | Desktop's: show the pill above the message box when `statusLine.show` is on. `false` hides only the pill. |
| `statusLine.detail` | `"auto"` | `auto`, `one`, `full`, `bar`, `reset`, `numbers`. |
| `statusLine.width` | `0` | Whole number 0–1000. 0 uses all free space. |
| `statusLine.autoScrollSeconds` | `0` | Whole number 0–600. 0 switches scrolling off. |
| `statusLine.home` | `false` | Show the status line at the bottom of Home (Desktop also requires `statusLine.strip`). |
| `toast.afterReply` | `"low"` | `off`, `always`, or `low` (only while a shown limit is below `colors.warningBelow`). |
| `toast.afterQuestion` | `false` | Show quota after a question. |
| `toast.afterCompaction` | `true` | Show quota after compaction. |
| `toast.whenAllFail` | `true` | Show quota when every provider fails. |
| `toast.resetNotice` | `"off"` | `off`, `weekly`, or `all`. |
| `toast.layout` | `"grouped"` | TUI only. `grouped` (a line per row under its provider) or `detailed` (two lines per row, the 5.x look). |
| `toast.seconds` | `9` | Whole number 1–120. |

### Colors

Roles are `good`, `warning`, `low`, `empty`, `title`, `provider`, `account`, `label`, `percent`, `reset`, `value`, `error`, `statusName`, `separator`, and `arrows`. Each `colors.<role>` follows the theme when unset. Set a role to `text`, `muted`, `accent`, `green`, `yellow`, `red`, `blue`, `bar`, or a `#rrggbb` color. `bar` follows the row's level color: by the share left against `colors.warningBelow` and `colors.lowBelow`, or by pace with `colors.levelBy: "pace"`.

| Setting | Default | Values |
| --- | --- | --- |
| `colors.levelBy` | `"left"` | `left` or `pace`. With `pace`, the level colors follow how fast a limit is used against even use until its reset: `good` at or under even use (an untouched limit included), `warning` up to 5 points faster than even use, `low` faster than that. Before a tenth of the window has passed, a fast pace says too little, so the row follows the share left, and a nearly used-up limit is still `low`. A row without a reset time or a known window length follows the share left. Whether a toast shows after a reply (`toast.afterReply: "low"`) still goes by the share left. **Bar colors follow** in the bar inspector. |
| `colors.warningBelow` | `50` | Whole number 0–100, percent left below which quota is getting low. |
| `colors.lowBelow` | `20` | Whole number 0–100, percent left below which quota is almost out. |

### Layout

| Setting | Default | Values |
| --- | --- | --- |
| `layout.bar` | `"blocks"` | `blocks`, `rounded-blocks`, `shades`, `rounded-shades`, `line`, `squares`, `dots`, `none`. Rounded ends in the terminal need a Nerd Font or a Powerline-patched font with rounded glyphs. |
| `layout.barWidth` | `"fill"` | `fill` takes the space the other columns leave, at most 20 cells on the sidebar and 10 on the collapsed panel; or a whole number 1–30. |
| `layout.evenUse` | `true` | The `┃` mark where even use until the reset would be, in the bars of every place, the Limits tab included. It is not the bar's value. Select a bar to toggle **Even-use mark**. |
| `layout.indent` | `1` | TUI only. Whole number 0–4. |
| `layout.labelWidth` | `8` | TUI only. Whole number 3–20: the most columns a row name takes. |
| `layout.providerGap` | `1` | Whole number 0–2. |
| `layout.separator` | `" · "` | Up to 5 characters. |

### Words

These settings apply across surfaces. JSON output never changes with them.

| Setting | Default | Values |
| --- | --- | --- |
| `words.percent` | `"left"` | `left`, `remaining`, `bare`, `used`. Bars and the even-use mark follow it, so `used` fills the bar by the share used. The expanded sidebar panel says the word in its title ("▼ Quota used") and its rows stay bare ("42%"); every other place writes "42% used". Colors and warning levels stay on the share left. |
| `words.reset` | `"smart"` | `smart`, `exact`, `compact`, `short`, `decimal`, or `percent`: the share of the window's time left (used, with `words.percent` `used`), then the time in its largest unit (`0%/91% 28d`); only the time when the window's start is unknown. |
| `words.resetDecimals` | `1` | Whole number 0–4. |
| `words.rowNames` | `"short"` | `short` (`5h`, `7d`) or `full` (`Weekly`), on the sidebar, collapsed panel, status line and toasts. |
| `words.detail` | `"summary"` | `detailed` includes supplementary rows. |
| `words.onlyCurrentModel` | `false` | Show only providers serving the current model. |
| `words.customProviderPrefix` | `true` | Prefix multiple custom providers with `Custom providers (...)`. `false` drops the prefix except on name clashes or partial errors. |
| `words.sessionTokens` | `"current"` | `current` counts this chat; `tree` adds its subagent sessions. |

### Providers

| Setting | Default | Values |
| --- | --- | --- |
| `providers.off` | `[]` | Provider ids switched off. `custom` means every custom definition. |
| `providers.custom` | `[]` | [Custom provider](providers.md#custom-providers) definitions, file only. |
| `providers.anthropic.binaryPath` | `"claude"` | CLI command or absolute or `~/` path without `..`, file only. |
| `providers.cursor.plan` | `"none"` | `none`, `pro` ($20 of API use a month), `pro-plus` ($70), `ultra` ($400). |
| `providers.cursor.includedApiUsd` | `null` | Positive monthly USD amount, used instead of the plan's. |
| `providers.cursor.billingCycleStartDay` | `null` | The day of the month your Cursor bill renews, 1–28. Unset uses the calendar month. |
| `providers.opencode.monthlyLimitUsd` | `null` | Positive monthly USD amount, used instead of the Console's budget or credit limit. |
| `providers.openai.codexCliSource` | `false` | For **Sign in with ChatGPT**, read [Codex CLI quota](providers.md#openai-and-xai) from the CLI sign-in. With multiple OpenAI logins the account IDs must match. Off never reads the CLI file. |
| `providers.openai.resetCredits` | `false` | Show manual rate limit resets per login. A positive count triggers one read-only request for expiration dates. |
| `providers.checking.minIntervalMs` | `300000` | Positive milliseconds between polls. A model turn can trigger a check after 30 seconds. [Anthropic](providers.md#anthropic-claude) waits at least 5 minutes or the configured interval, whichever is longer. OpenCode processes sharing a snapshot count from the last check of the same saved login. |
| `providers.checking.requestTimeoutMs` | unset | Positive milliseconds, for every provider. Unset, each uses its own: `5000`, except OpenCode Zen and Xiaomi MiMo `10000`, the Alibaba Coding Plan and Token Plan `10000` for the local CLI they run, and Google AGY and Gemini CLI `8000` to sign in and `6000` for the quota. xAI's plan-label lookup waits at most `2000`. |
| `providers.checking.waitForQuotaReset` | `true` | On a model limit error, wait until 1 minute after the earliest used-up window resets, at most 5 hours. `false` keeps normal retry timing. |
| `providers.pricing.source` | `"auto"` | `auto`, `bundled`, `runtime`. |
| `providers.pricing.autoRefreshDays` | `7` | Whole number of days, at least 1. |
| `providers.pricing.refreshConnectedProviders` | `false` | Include connected providers in Usage pricing. Quota downloads the public models.dev catalog and matches names locally. Explicit OpenCode prices win. Missing prices wait until the next refresh or manual download. The built-in list stays unchanged. |

Usage applies the current project's local OpenCode prices (`providers.<provider>.models.<model>.cost` in `opencode.json` or `opencode.jsonc`) to all displayed history before automatic matching, including cache rates, zero prices and context tiers. Cursor estimates and local budgets keep their automatic prices.

### System

| Setting | Default | Values |
| --- | --- | --- |
| `system.exportFile` | `false` | Write quota JSON when the snapshot changes. See [External integration](external-integration.md). |
| `system.exportPath` | `""` | Empty uses `$XDG_CACHE_HOME/opencode/quota-export.json`; otherwise an absolute or `~/` path without `..`. File only. |
| `system.telemetry` | `false` | Publish quota and cache-age metrics through OpenCode's global OpenTelemetry MeterProvider. |
| `system.settingsMenu` | `"new"` | TUI only. In **Plugin → Settings menu**, **New** (`"new"`) opens **Customize**. **Classic** (`"classic"`) opens **Layout** on **All places** and adds the **Colors** tab. |
| `system.oldCommands` | `true` | List the 4.x and 5.x `/tokens_*` commands, each `/quota_usage` on its range. |

</details>
