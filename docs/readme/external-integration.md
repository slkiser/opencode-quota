[← Back to README](../../README.md)

# Share quota with other tools

A plugin or tool can [publish quota to OpenCode Quota](#publish-quota-from-a-plugin-or-tool). OpenCode Quota can also share quota data with scripts, status bars, CI, and monitoring tools. None of these options make extra provider requests.

| What you need | Use |
| --- | --- |
| Run a command and get JSON | `opencode-quota show --json` |
| Read the same JSON often | Export file |
| Send numbers to a monitoring system | OpenTelemetry metrics |

## 1. Get JSON from a command

```bash
opencode-quota show --json

# Only Copilot
opencode-quota show --json --provider copilot

# Exit with an error when comparable quota is below 5% (for example in CI)
npx @slkiser/opencode-quota show --json --threshold 5
```

It works with OpenCode closed: it reads saved quota and current external files without asking providers. See [Terminal commands](troubleshooting.md#terminal-commands).

`--threshold` exit codes:

| Code | Meaning |
| --- | --- |
| `0` | Results are complete and none is below the threshold |
| `1` | At least one comparable cached percentage is below the threshold, or the command failed |
| `2` | Results were incomplete or no comparable percentage was found |

## 2. Read an export file

For a status bar or another tool that checks quota often. Turn on **Quota file (JSON)** on the Plugin tab (`/quota_status`), or add this to `opencode-quota/settings.jsonc` ([where](configuration.md#where-settings-live)):

```jsonc
{ "system": { "exportFile": true } }
```

The file is `~/.cache/opencode/quota-export.json` (`$XDG_CACHE_HOME/opencode/quota-export.json` when `XDG_CACHE_HOME` is set); `system.exportPath` changes it. OpenCode's background service rewrites it each time its quota changes, and it keeps its last contents when OpenCode stops.

<details>
<summary><strong>tmux and Starship examples</strong></summary>

tmux config:

```bash
set -g status-interval 30
set -g status-right '#(jq -r "[.providers|to_entries[]|select(.value.status==\"ok\")|first(.value.entries[]?|select(.renderType==\"percent\" and .percentRemaining!=null))|(.percentRemaining|floor|tostring)+\"%\"]|join(\" | \")" ~/.cache/opencode/quota-export.json 2>/dev/null)'
```

`starship.toml`:

```toml
[custom.quota]
command = "jq -r '[.providers|to_entries[]|select(.value.status==\"ok\")|first(.value.entries[]?|select(.renderType==\"percent\" and .percentRemaining!=null))|(.percentRemaining|floor|tostring)+\"%\"]|join(\" \")' ~/.cache/opencode/quota-export.json 2>/dev/null"
when = "true"
interval = 60
```

</details>

## 3. Send OpenTelemetry metrics

Only when OpenCode's server process (normally the background service) already has an OpenTelemetry metrics provider and exporter; OpenCode Quota does not create or configure them. Turn on **OpenTelemetry metrics** on the Plugin tab (`/quota_status`), or add this to `opencode-quota/settings.jsonc`:

```jsonc
{ "system": { "telemetry": true } }
```

OpenCode Quota then publishes two gauges from the results already in memory, with no refresh loop of its own. Without a global metrics provider, nothing is sent.

| Metric | Meaning | Labels |
| --- | --- | --- |
| `opencode.quota.consumed` | Used quota from `0` to `1` | `quota.provider`, `quota.result_type`, `quota.window` |
| `opencode.quota.cache.age` | Age of cached data in seconds | `quota.provider` |

<details>
<summary><strong>Metric values and privacy</strong></summary>

`opencode.quota.consumed` uses percentage rows only: `(100 - percentRemaining) / 100`, limited to `0` to `1`. Rows without a percentage feed neither gauge.

- `quota.provider` is a maintained provider ID, `custom`, or `other`.
- `quota.result_type` is `quota` (rate limits too), `usage` (spending too), `budget`, `balance`, or `status`.
- `quota.window` is `rpm`, `hour`, `five_hour`, `session`, `day`, `week`, `month`, `year`, `mcp`, `code_review`, or `unknown`.

When several rows map to the same labels, OpenCode Quota reports the highest consumed ratio or oldest cache age. Display names, account IDs, configured source IDs, credentials, URLs, paths, errors, and raw responses are never labels.

</details>

## JSON basics

The command and export file both use JSON schema version `3`. Every provider has a `status`, and the other fields depend on it:

| Status | Meaning | Fields |
| --- | --- | --- |
| `ok` | Data is available | `fetchedAt`, `entries` |
| `partial` | Some data worked and some failed | `fetchedAt`, `entries`, `errors` |
| `error` | The provider failed | `fetchedAt`, a safe `error` message |
| `unavailable` | Not set up, or no saved data | none required |

Treat `status: "partial"` as incomplete. A provider's `error` (and each `errors` message) is the short text the TUI shows, for example `Sign in again` or `Provider error 503`. `show --json` combines saved quota with current external rows; the export file writes each provider's last check, a failed one too.

A percentage entry has `renderType: "percent"` and `percentRemaining`. A value entry has `renderType: "value"` and `value`: the text the TUI shows (for example `$12.50 left` or `$2.50/$10.00`), or `Enabled` / `Disabled` for a yes/no row. A provider can have several rows of both kinds, so select by `renderType` and `resultType`, never by position. The `words` settings never change JSON, threshold checks use percentage rows only, and version 3 has no row prominence or separate used, limit, and remaining amounts.

Every entry has these fields:

| Field | Meaning |
| --- | --- |
| `id` | The row's stable id, `provider.key` (for example `copilot.allowance`), the same id the TUI's hide, rename and order settings use. External rows include the account ID. Built-in rows can share an ID across accounts. |
| `name` | `Provider (account) Label`, for example `Copilot (pro) Premium requests` |
| `resultType` | `quota` (rate limits too), `usage` (spending too), `budget`, `balance`, or `status` |
| `acquisitionMethod` | `remote_api`, `dashboard_scrape`, `local_cli`, or `local_estimation` |
| `ownership` | `maintained`, or `user_configured` for rows from external files or `providers.custom` |
| `authority` | `provider_reported` or `locally_derived` |

Optional entry fields are `account` (the account the TUI shows, for example `pro`; two logins with the same account get `pro` and `pro 2`), `window` (for example `5h`, `Weekly`, `Monthly`) and `resetAt` (Unix seconds).

Secrets, credentials, URLs, checked paths, and raw provider responses remain excluded from public JSON. Use `/quota_status` for live diagnostics.

Rows from a `providers.custom` definition appear under `providers["quota-providers"]`, each with the id `quota-providers.custom.<definition id>.<key>`. After a check, that provider's `sources` lists every definition except the built-in tunings, in file order, each with exactly `id`, `providerId`, `status` (`ok`, `error` or `unavailable`) and `entryCount`. A switched-off definition has `"enabled": false` instead of a `status`, and `entryCount` `0`. A definition can be `ok` while failed mapping candidates make the provider `partial`.

<details>
<summary><strong>Small JSON example</strong></summary>

```json
{
  "version": 3,
  "exportedAt": 1748736000,
  "fromCache": true,
  "cacheAgeSeconds": 42,
  "providers": {
    "copilot": {
      "status": "ok",
      "fetchedAt": 1748735958,
      "entries": [
        {
          "id": "copilot.allowance",
          "name": "Copilot (pro) Premium requests",
          "account": "pro",
          "resultType": "quota",
          "acquisitionMethod": "remote_api",
          "ownership": "maintained",
          "authority": "provider_reported",
          "renderType": "percent",
          "percentRemaining": 62.3
        }
      ]
    }
  }
}
```

</details>

## Publish quota from a plugin or tool

A local tool can publish a complete snapshot in one UTF-8 JSON file per source. Quota discovers the files automatically across projects. The publisher owns collection and authentication. Quota only reads data and never runs the publisher.

Create `sources/` beside `snapshot-v6.json`. The usual location is `$XDG_STATE_HOME/opencode/opencode-quota/sources/`, with `~/.local/state` as the default state home. On Windows without an XDG override, publishers can also use `%LOCALAPPDATA%\opencode\opencode-quota\sources\`. A matching filename beside the snapshot takes priority.

Write to a temporary file such as `junie.tmp` in that directory, close it, then rename it over `junie.json`. Use private file permissions. Keep secrets and personal identifiers out of the filename, labels, IDs and values. Source IDs appear in diagnostics, and display data can reach exports.

### Example files

Replace the timestamps with the actual observation and reset times before saving. Use ISO 8601 timestamps with seconds and a time zone. Old examples expire.

**Claude Code with two accounts** in `claude-code.json`

```json
{
  "version": 1,
  "label": "Claude Code",
  "updatedAt": "2026-12-17T10:00:00Z",
  "accounts": [
    {
      "id": "work",
      "label": "Work",
      "opencodeProviderId": "claude-work",
      "rows": [
        { "id": "session", "label": "5 hours", "window": "five_hour", "percentRemaining": 72, "resetsAt": "2026-12-17T12:00:00Z" },
        { "id": "weekly", "label": "Weekly", "window": "week", "percentRemaining": 59, "resetsAt": "2026-12-21T10:00:00Z" }
      ]
    },
    {
      "id": "home",
      "label": "Home",
      "opencodeProviderId": "claude-home",
      "rows": [
        { "id": "session", "label": "5 hours", "window": "five_hour", "percentRemaining": 33 }
      ]
    }
  ]
}
```

**Junie balance** in `junie.json`

```json
{
  "version": 1,
  "label": "Junie",
  "updatedAt": "2026-12-17T10:00:00Z",
  "accounts": [
    {
      "id": "main",
      "rows": [
        { "id": "credits", "label": "Balance", "type": "balance", "value": "$12.50 left" }
      ]
    }
  ]
}
```

**Devin budget** in `devin.json`

```json
{
  "version": 1,
  "label": "Devin",
  "updatedAt": "2026-12-17T10:00:00Z",
  "expiresAt": "2026-12-17T10:30:00Z",
  "accounts": [
    {
      "id": "team",
      "rows": [
        { "id": "budget", "label": "Monthly budget", "type": "budget", "window": "month", "percentRemaining": 42.5 }
      ]
    }
  ]
}
```

### Source format (version 1)

- Name the file `<source-id>.json`. Source and account IDs match `^[a-z0-9][a-z0-9_-]{0,47}$`. Quota reads up to 64 regular files directly in the directory, each at most 128 KiB. It ignores symlinks, subdirectories, dotfiles and temporary files.
- Each file requires `version: 1`, `label`, `updatedAt` and `accounts` (0–32 accounts, 256 rows total). Optional `expiresAt` sets a default for its rows. Keep account IDs unique in the file and row IDs unique within each account.
- Each account requires `id` and `rows`. Optional `label` adds the name in parentheses. Optional `opencodeProviderId` matches the exact provider ID OpenCode uses for the model. Use distinct provider IDs to distinguish accounts. Matching controls the current-model filter, Limits marker, Desktop composer and retry wait. For retries, the exhausted row must have been observed within the last minute and have a future reset time.
- Each row needs `id` matching `^[a-z0-9_]{1,48}$`, `label` and exactly one of `percentRemaining` (a finite number up to 100, negative when over quota) or `value` (display text up to 200 characters). Labels and values must be nonempty after terminal escapes and control characters are removed. Labels allow up to 80 characters.
- Optional `type` defaults to `quota`. Other choices are `budget`, `usage`, `balance` and `status`. Optional `window` accepts `rpm`, `hour`, `five_hour`, `session`, `day`, `week`, `month`, `year`, `mcp` and `code_review`.
- A row's `expiresAt` overrides the file default. The earlier of that expiry and `resetsAt` removes the row. With neither, it lasts one hour. The maximum lifetime is eight days. Both durations start at the row's optional `observedAt` or otherwise the file's `updatedAt`.

Quota reads the files at startup and on refresh, watches for replacements and polls as a fallback. Delete the file or write `"accounts": []` to clear its rows. A malformed file affects only that source. Check `/quota_status` for diagnostics.

The provider ID is always `ext-<source-id>`. Even `anthropic.json` produces a separate `ext-anthropic` provider. Keep IDs stable so a renamed or returning row keeps its layout, for example `ext-claude-code.account.work.weekly`. To turn off one source, add `"ext-junie"` to `providers.off` in [settings.jsonc](configuration.md#where-settings-live). Use `"external"` to turn off all files.

With OpenCode closed, `opencode-quota show --provider ext-junie`, `opencode-quota show --json --provider ext-junie` and `opencode-quota status --provider ext-junie` read the file directly. The short name `junie` also works when unambiguous. Built-in IDs and aliases take precedence.
