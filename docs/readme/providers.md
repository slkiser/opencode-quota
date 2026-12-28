[← Back to README](../../README.md)

# Providers

Jump to: [Pre-configured providers](#pre-configured-providers) · [External sources](#external-sources) · [Custom providers](#custom-providers) · [API keys](#api-keys) · [Setup notes](#provider-setup-notes)

## Pre-configured providers

Most providers work automatically. `Automatic` means OpenCode Quota reuses the login you saved with OpenCode's `/connect`, read through OpenCode 2's plugin API. Open a **Needs setup** link only if you use that provider.

- Several logins for one provider? Each gets its own rows, and `(active)` marks the one OpenCode uses.
- A provider can appear in both audience tables when the vendor sells both.

### American providers

<details open>
<summary><strong>Personal</strong></summary>

| Provider           | Auth/setup                             | Data from          | Reports            |
| ------------------ | -------------------------------------- | ------------------ | ------------------ |
| Anthropic (Claude) | [Needs setup](#anthropic-claude)       | Local CLI/OAuth    | Quota              |
| Claude API         | [Needs setup](#claude-api)              | Dashboard API      | Balance            |
| Command Code       | Automatic                              | Remote API         | Quota              |
| Cursor             | [Needs setup](#cursor)                 | Local estimate     | Budget and spend   |
| GitHub Copilot     | Automatic                              | Remote API         | Budget and usage   |
| Google AGY         | [Needs setup](#google-agy-quick-setup) | Remote API         | Quota              |
| Google AGY (ACP)   | [Needs setup](#google-agy-acp)         | Local CLI          | Quota              |
| Google AI Plan     | Automatic                              | Remote API         | Quota              |
| Ollama Cloud       | Automatic                              | Remote API         | Quota and balance  |
| OpenAI             | Automatic                              | Remote API         | Quota and credits  |
| OpenCode Go        | Automatic                              | Remote API         | Quota              |
| OpenCode Zen       | Automatic                              | Remote API         | Budget and balance |
| OpenRouter         | Automatic                              | Remote API         | Budget and spend   |
| xAI                | Automatic                              | Remote API         | Quota              |

</details>

<details>
<summary><strong>Business / Enterprise</strong></summary>

| Provider                | Auth/setup                             | Data from          | Reports            |
| ----------------------- | -------------------------------------- | ------------------ | ------------------ |
| Anthropic (Claude)      | [Needs setup](#anthropic-claude)       | Local CLI/OAuth    | Quota              |
| Claude API              | [Needs setup](#claude-api)              | Dashboard API      | Balance            |
| Command Code            | Automatic                              | Remote API         | Quota              |
| Cursor                  | [Needs setup](#cursor)                 | Local estimate     | Budget and spend   |
| Gemini CLI              | [Needs setup](#gemini-cli)             | Remote API         | Quota              |
| GitHub Copilot          | [Needs setup](#github-copilot)         | Remote API         | Budget and usage   |
| Google AGY              | [Needs setup](#google-agy-quick-setup) | Remote API         | Quota              |
| Google AGY (ACP)        | [Needs setup](#google-agy-acp)         | Local CLI          | Quota              |
| OpenAI                  | Automatic                              | Remote API         | Quota and credits  |
| OpenCode Zen            | Automatic                              | Remote API         | Budget and balance |
| OpenRouter              | Automatic                              | Remote API         | Budget and spend   |
| xAI                     | Automatic                              | Remote API         | Quota              |

These tables show which plans a vendor sells. Except for Copilot organization/enterprise billing, each integration reports one signed-in account, seat, API key, or workspace.

</details>

### Chinese providers

<details open>
<summary><strong>Personal</strong></summary>

| Provider                      | Auth/setup                                                          | Data from      | Reports            |
| ----------------------------- | ------------------------------------------------------------------- | -------------- | ------------------ |
| Alibaba Coding Plan           | [Needs setup](#alibaba-coding-plan)                                 | Local CLI      | Quota and requests |
| Alibaba Token Plan            | [Needs setup](#alibaba-token-plan)                                  | Local CLI      | Quota              |
| DeepSeek                      | Automatic                                                           | Remote API     | Balance and status |
| Kimi Code                     | Automatic                                                           | Remote API     | Quota              |
| Kimi Code (CN)                | Automatic                                                           | Remote API     | Quota              |
| MiniMax Token Plan            | Automatic                                                           | Remote API     | Quota              |
| MiniMax Token Plan (CN)       | Automatic                                                           | Remote API     | Quota              |
| Xiaomi MiMo                   | [Needs setup](#xiaomi-mimo)                                         | Dashboard API  | Quota and balance  |
| Z.ai Coding Plan              | Automatic                                                           | Remote API     | Quota              |
| Zhipu Coding Plan             | Automatic                                                           | Remote API     | Quota              |

</details>

<details>
<summary><strong>Business / Team</strong></summary>

| Provider                 | Auth/setup                         | Data from    | Reports |
| ------------------------ | ---------------------------------- | ------------ | ------- |
| Alibaba Token Plan       | [Needs setup](#alibaba-token-plan) | Local CLI    | Quota and credits |
| Kimi Code                | Automatic                          | Remote API   | Quota   |
| Kimi Code (CN)           | Automatic                          | Remote API   | Quota   |
| MiniMax Token Plan       | Automatic                          | Remote API   | Quota   |
| MiniMax Token Plan (CN)  | Automatic                          | Remote API   | Quota   |
| Z.ai Coding Plan         | Automatic                          | Remote API   | Quota   |
| Zhipu Coding Plan        | Automatic                          | Remote API   | Quota   |

Except for Alibaba Token Plan, which reports one Credits row per team seat, these show only your own member API key's usage, not the whole organization's.

</details>

## External sources

If another plugin or tool already knows your quota, have it write a version 1 JSON file in the `sources/` folder beside `snapshot-v6.json`. OpenCode Quota picks it up automatically. See the [file format](external-integration.md#source-format-version-1) and [copy-paste examples for Claude Code, Junie and Devin](external-integration.md#example-files).

For example, `claude-code.json` can show Claude Code (Work) and Claude Code (Home) independently of the built-in Anthropic provider. `junie.json` can show a balance with no account label. Check a source with `opencode-quota status --provider ext-junie`. To disable Junie, merge the following into [settings.jsonc](configuration.md#where-settings-live). Use `"external"` in place of `"ext-junie"` to disable all external sources.

```json
{ "providers": { "off": ["ext-junie"] } }
```

## Custom providers

Providers OpenCode Quota doesn't include (for example Chutes AI, NanoGPT, Synthetic, Kilo Gateway) can be added as a custom provider, read from the provider's quota API (`remote-api`) or estimated by counting OpenCode's requests (`local-estimate`). Ask your agent to add a custom provider: paste this into OpenCode and replace `<provider>`:

```text
Add a custom OpenCode Quota provider for <provider> with the quota_provider_add tool, following docs/readme/providers.md#custom-providers in https://github.com/slkiser/opencode-quota. Never put a key or other secret in the definition: set apiKeyEnv to the name of the environment variable that holds the key, or leave it out to use the key OpenCode has for that provider. The tool saves the provider switched off; tell me the address and key source it returns. After I switch it on, test it with quota_provider_test, and fix what it reports (add it again with the same id; I switch it on again) until it shows rows.
```

The agent saves the provider switched off: until you switch it on, it is never fetched and its key is never sent, and no agent tool can switch it on. Switch it on by setting `"enabled": true` in `opencode-quota/settings.jsonc`, or tick it in `/quota_settings` → **Providers**, which shows its address and the key it sends. The agent tools change only OpenCode Quota's own settings file, never `opencode.json`, and refuse a definition holding anything that looks like a key.

To write one yourself, add it to `providers.custom` in `settings.jsonc` ([where](configuration.md#where-settings-live)); `/quota_status` checks it with the plugin's own validator.

- **Identity:** `id` is the stable identity; add `providerId` only when it differs. A definition is on unless it has `"enabled": false`. Definitions keep file order, and `custom` in `providers.off` skips them all.
- **Credentials:** an API-key login saved in OpenCode 2 (`opencode.db`) for that provider id (the active login OpenCode uses), then the variable named by `apiKeyEnv`, then `provider.<providerId>.options.apiKey` in the [OpenCode config files](troubleshooting.md#opencode-config-files) (no `{env:…}` unless it names `apiKeyEnv`).
- **Models:** `modelIds` only limits `words.onlyCurrentModel` and which requests a local estimate counts. Use exact, case-sensitive model ids without the provider prefix, or leave it out to cover every model of that provider.
- **Check interval:** optional `minIntervalMs` is a positive whole number of milliseconds between automatic checks of this definition (for example `600000` for ten minutes). OpenCode processes sharing a snapshot count from the last check of the same saved login. Skipped checks keep the last rows and error. Manual refresh and `/quota_status` check immediately.
- **Local estimate:** 1–16 windows; `utc-day` resets at UTC midnight, `rolling` uses `durationMinutes` (up to 366 days). Every window needs `requestLimit`; `usdBudget` is optional. Each check counts the completed requests in OpenCode's own messages; nothing else is stored.
- **Local estimate prices:** the automatic match comes first (models.dev, and Cursor's own prices for Auto, Composer and Grok); `pricingModelMap` is used only where it finds none and cannot override a successful automatic match. If any request cannot be priced, the request counts stay and the budget percentage is reported unavailable.
- **Not accepted:** scripts, methods, custom headers, templates, executable mappings, regular expressions, JSONPath, and automatic endpoint discovery.
- A custom model provider still needs its normal OpenCode provider/model config. `/connect` → **Other** stores its credential, not its model setup.
- OpenRouter is built in; a custom OpenRouter definition only helps for a different endpoint or label. Alibaba Token Plan uses the reserved `alibaba-token-plan` id and stays a separate official-CLI provider; `alibaba-token-plan-cn` is another name for the same CLI.

<details>
<summary><strong>Example: a remote API and a local estimate</strong></summary>

```jsonc
{
  "providers": {
    "custom": [
      {
        "id": "openrouter-primary",
        "providerId": "openrouter",
        "label": "OpenRouter Primary",
        "mode": "remote-api",
        "url": "https://openrouter.ai/api/v1/key",
        "format": "openrouter-key-v1",
        "apiKeyEnv": "OPENROUTER_API_KEY",
      },
      {
        "id": "private-gateway",
        "label": "Private Gateway Estimate",
        "mode": "local-estimate",
        "modelIds": ["model-a"],
        "windows": [
          { "id": "daily", "label": "Daily", "type": "utc-day", "requestLimit": 1000, "usdBudget": 25 },
        ],
      },
    ],
  },
}
```

</details>

<details>
<summary><strong>Recipes: Vercel AI Gateway, Vercel Token Pass, Moonshot, Poe</strong></summary>

Add the providers you use to `providers.custom` in `settings.jsonc`, then set the key variable (or use an API-key login saved in OpenCode):

```jsonc
{
  "providers": {
    "custom": [
      {
        // Vercel AI Gateway: team credit balance and total spend, in USD.
        "id": "vercel-credits",
        "providerId": "vercel",
        "label": "Vercel AI Gateway",
        "mode": "remote-api",
        "url": "https://ai-gateway.vercel.sh/v1/credits",
        "format": "json-v1",
        "apiKeyEnv": "AI_GATEWAY_API_KEY",
        "adapter": {
          "mappings": [
            { "resultType": "balance", "name": "Balance", "label": "Balance:", "unit": "USD", "unitPosition": "suffix", "metric": { "type": "value", "valueType": "balance", "value": { "path": ["balance"] } } },
            { "resultType": "spend", "name": "Spend", "label": "Spend:", "unit": "USD", "unitPosition": "suffix", "metric": { "type": "value", "valueType": "spend", "value": { "path": ["total_used"] } } }
          ]
        }
      },
      {
        // Moonshot / Kimi API platform (not Kimi Code, which is built in): available balance, in USD.
        "id": "moonshot-balance",
        "providerId": "moonshotai",
        "label": "Moonshot",
        "mode": "remote-api",
        "url": "https://api.moonshot.ai/v1/users/me/balance",
        "format": "json-v1",
        "apiKeyEnv": "MOONSHOT_API_KEY",
        "adapter": {
          "mappings": [
            { "resultType": "balance", "name": "Balance", "label": "Balance:", "unit": "USD", "unitPosition": "suffix", "metric": { "type": "value", "valueType": "balance", "value": { "path": ["data", "available_balance"] } } }
          ]
        }
      },
      {
        // Poe: point balance (points, not money).
        "id": "poe-points",
        "providerId": "poe",
        "label": "Poe",
        "mode": "remote-api",
        "url": "https://api.poe.com/usage/current_balance",
        "format": "json-v1",
        "apiKeyEnv": "POE_API_KEY",
        "adapter": {
          "mappings": [
            { "resultType": "balance", "name": "Points", "label": "Points:", "unit": "points", "unitPosition": "suffix", "metric": { "type": "value", "valueType": "balance", "value": { "path": ["current_point_balance"] } } }
          ]
        }
      }
    ]
  }
}
```

On Vercel Token Pass, use this provider instead of the `vercel-credits` one above (one custom provider can cover a provider id):

```jsonc
{
  "providers": {
    "custom": [
      {
        // Vercel Token Pass: shared monthly allowance and the 5-hour window, as percent used.
        // The allowance covers different list-price usage by model; see the Token Pass docs.
        "id": "vercel-token-pass",
        "providerId": "vercel",
        "label": "Vercel Token Pass",
        "mode": "remote-api",
        "url": "https://ai-gateway.vercel.sh/v1/credits",
        "format": "json-v1",
        "apiKeyEnv": "AI_GATEWAY_API_KEY",
        "adapter": {
          "mappings": [
            {
              "resultType": "quota",
              "name": "Monthly",
              "label": "Monthly:",
              "resetTime": { "path": ["token_pass", "resets_at"], "encoding": "iso-8601" },
              "metric": {
                "type": "remaining-limit",
                "remaining": { "path": ["token_pass", "remaining"] },
                "limit": { "path": ["token_pass", "granted"] }
              }
            },
            {
              "resultType": "quota",
              "name": "5-hour",
              "label": "5-hour:",
              "resetTime": { "path": ["token_pass", "window", "resets_at"], "encoding": "iso-8601" },
              "metric": {
                "type": "used-limit",
                "used": { "path": ["token_pass", "window", "used"] },
                "limit": { "path": ["token_pass", "window", "limit"] }
              }
            }
          ]
        }
      }
    ]
  }
}
```

- They follow the providers' docs; the Vercel Token Pass recipe was tested with a real key. [Token Pass](https://vercel.com/docs/ai-gateway/token-pass), [Vercel AI Gateway credits](https://vercel.com/docs/ai-gateway/sdks-and-apis/rest-api#check-credit-balance), [Moonshot balance](https://platform.kimi.ai/docs/api/balance), [Poe usage API](https://creator.poe.com/docs/resources/usage-api).
- Vercel Token Pass: the percent is of the shared allowance across featured models. The list-price usage it covers depends on the model's tier multiplier, for example $100 for GLM 5.3 and $50 off-peak for DeepSeek V4.1 Flash on Token Pass ($5/month). Token Pass Plus has no 5-hour window, so that row is omitted when `window` is `null`.
- Poe: a Poe sign-in made through OpenCode's OAuth can't be used here. Create a key at [poe.com/api/keys](https://poe.com/api/keys) and set `POE_API_KEY`.

</details>

<details>
<summary><strong>Remote API response rules</strong></summary>

`mode: "remote-api"` accepts three formats:

- `quota-v1` reads the standard OpenCode Quota envelope.
- `json-v1` maps fields from a strict JSON response through a declarative adapter.
- `openrouter-key-v1` reads OpenRouter's key response, with the same rows as the [built-in OpenRouter](#openrouter).

A `quota-v1` response looks like this:

```json
{
  "version": "quota-v1",
  "entries": [
    { "kind": "percent", "name": "Requests", "resultType": "quota", "percentRemaining": 42, "label": "Daily:" },
    { "kind": "value", "name": "Spend", "resultType": "spend", "value": "$12.50" }
  ]
}
```

A `json-v1` adapter is built from literal property segments, compatible metric sources, and optional units and timestamps. This example maps `remaining`, `limit`, and `status` from one response object:

```json
{
  "mappings": [
    {
      "resultType": "quota",
      "name": "Requests",
      "label": "Daily:",
      "unit": "requests",
      "unitPosition": "suffix",
      "metric": { "type": "remaining-limit", "remaining": { "path": ["remaining"] }, "limit": { "path": ["limit"] } }
    },
    { "resultType": "status", "name": "Status", "metric": { "type": "status", "value": { "path": ["status"] } } }
  ]
}
```

Adapter rules:

- **Rows:** optional `rowsPath` and 1–16 `mappings`. Without `rowsPath`, an object is one item and an array is a list of items; with it, the array it names is the list. A list holds 1–100 items, and each mapping makes one row per item. With more than one item, the rows are numbered `Daily 1`, `Daily 2`, …: item 1 keeps the plain row id and later items add `.2`, `.3`, ….
- **Mapping names:** each name keys its rows, so names must still differ when spaces count as `_` (`Daily limit` and `Daily_limit` clash; `Daily-limit` is fine).
- **Paths:** 1–8 literal own-property segments of 1–64 Unicode code points. Dots and brackets mean nothing special; array indexes and the segments `__proto__`, `prototype`, and `constructor` are rejected.
- **Size:** adapter input is limited to 8 container levels, 128 objects, 384 object properties, and 640 array elements, and a response to 32 container levels. Names and labels are 1–80 code points (a numbered row's label is shortened so its number fits), units 1–32, and status/display output at most 160.
- **Metrics:** `percentage`, `used-limit`, `remaining-limit`, `spend-budget`, `remaining-budget`, `value`, and `status`. Calculations are fixed; no formulas or fallback parsing.
- **Numbers:** exactly one `path` or `literal`, finite, with absolute magnitude at most `1e15`. A response may also write a number as text if it is a plain decimal like `"95.50"` or `"-3"` (spaces around it are ignored); other text such as `"95.50 USD"` or `"1e3"` is rejected. Zero is not the same as missing or `null`. Path sources may use `divideBy` with `100`, `1000`, or `1000000`.
- **Timestamps:** `iso-8601`, `unix-seconds`, or `unix-milliseconds`. ISO needs a time zone, allows 1–3 fractional digits and offsets through `±14:00`, and must fall within years 1970–9999. Output is canonical UTC ISO.
- **Errors:** a bad mapping candidate gets a fixed, redacted diagnostic while the valid ones stay visible.

Metric compatibility and fixed output:

| `metric.type`      | Allowed `resultType`            | Percent or value output                                    |
| ------------------ | ------------------------------- | ---------------------------------------------------------- |
| `percentage`       | `quota`, `rate_limit`, `budget` | remaining: `percentage`; used: `100 - percentage`          |
| `used-limit`       | `quota`, `rate_limit`           | `(limit - used) / limit * 100`                             |
| `remaining-limit`  | `quota`, `rate_limit`           | `remaining / limit * 100`                                  |
| `spend-budget`     | `budget`                        | `(budget - spend) / budget * 100`                          |
| `remaining-budget` | `budget`                        | `remaining / budget * 100`                                 |
| `value`            | Determined by `valueType`       | The selected numeric value                                 |
| `status`           | `status`                        | The selected bounded text value                            |

For `metric.type: "value"`:

| `valueType` | Allowed `resultType`           | Negative values |
| ----------- | ------------------------------ | --------------- |
| `used`      | `quota`, `rate_limit`, `usage` | Rejected        |
| `limit`     | `quota`, `rate_limit`          | Rejected        |
| `remaining` | `quota`, `rate_limit`          | Allowed         |
| `balance`   | `balance`                      | Allowed         |
| `spend`     | `spend`                        | Rejected        |
| `budget`    | `budget`                       | Rejected        |

Pair denominators (`limit` and pair-form `budget`) must be greater than zero. Remaining values cannot exceed their denominator; used and spend may exceed it, so the calculated remaining percentage may be negative. A direct remaining percentage may be negative but cannot exceed 100; a direct used percentage must be non-negative and may exceed 100. Values are never clamped.

`unit` and `unitPosition` must appear together. Units are forbidden for `percentage` and `status`, and show only on `value` rows: prefix like `€2`, suffix like `2 tokens`. A value with unit `$` or `USD` (in any case, such as `usd`) is money and shows like built-in money, `$1,234.57` or `-$3.50`, in either position. Other recognized three-letter currency codes also use the built-in money format in either position, so `485.401875` with unit `RUB` shows as `485.40 RUB`. Other values show at most 15 significant digits, so `0.7` with `divideBy: 100` shows as `0.007`.

**Never put secrets in adapter display configuration.** Static `name`, `label`, and `unit` fields and every `literal` can appear in written configuration, cache identity, rendered quota rows, or exports.

OpenCode Quota sends a fixed authenticated `GET` and waits up to `providers.checking.requestTimeoutMs` (5 seconds unset). The URL must use HTTPS, except for loopback testing. Redirects and URLs containing credentials, queries, or fragments are rejected. Responses must be JSON and are limited to 256 KiB; a `quota-v1` envelope holds at most 100 rows.

</details>

## API keys

These providers read an API key from, in order: an API-key login, not an OAuth sign-in, saved in OpenCode 2 (`opencode.db`) (the active login OpenCode uses), then an environment variable, then `provider.<id>.options.apiKey` (or OpenCode 2's native `providers.<id>.settings.apiKey`) in the session's [OpenCode config files](troubleshooting.md#opencode-config-files). This is the order OpenCode itself uses: a saved login wins over an environment variable, and the quota plugin shows the account OpenCode is signed in as.

- Config counts as in OpenCode: the highest-ranked file that sets `apiKey` decides, so `""` there (or `null` in the native form) means no key from config, even when a lower file has one. A native `providers.<id>` entry replaces the `provider.<id>` entry with the same id. A `provider.<id>` entry OpenCode 2 drops for a wrong-typed field (such as `"apiKey": null`, or a `baseURL` that is not text) sets nothing, so a lower file's key still counts.
- A whole value `{env:NAME}` is filled in only when `NAME` is one of that provider's own variables and is set. Other templates, such as `{file:…}`, are not filled in.

| Provider                | Environment variables (first match wins)              | Notes |
| ----------------------- | ----------------------------------------------------- | ----- |
| Command Code            | `CMD_API_KEY`                                         | See [Command Code](#command-code). |
| DeepSeek                | `DEEPSEEK_API_KEY`                                     | See [DeepSeek](#deepseek). |
| Kimi Code / Kimi Code (CN) | See [Kimi Code](#kimi-code)                         | Each region has its own keys. |
| MiniMax Token Plan      | `MINIMAX_CODING_PLAN_API_KEY`, `MINIMAX_API_KEY`       | International endpoint. Runtime/config ids like `minimax` and `minimax-coding-plan` use this provider. |
| MiniMax Token Plan (CN) | `MINIMAX_CHINA_CODING_PLAN_API_KEY`                    | Config under `minimax-china-coding-plan`, `minimax-cn-coding-plan`, `minimax-cn`, or `minimax-china`. Runtime id `minimax-cn-coding-plan` uses this provider. |
| Ollama Cloud            | `OLLAMA_API_KEY`                                       | See [Ollama Cloud](#ollama-cloud). |
| OpenCode Go             | `OPENCODE_API_KEY`                                     | Has its own order; see [OpenCode Go](#opencode-go). |
| OpenRouter              | `OPENROUTER_API_KEY`                                   | See [OpenRouter](#openrouter). |
| Z.ai Coding Plan        | `ZAI_API_KEY`, `ZAI_CODING_PLAN_API_KEY`               | A malformed fallback login shows as an auth error. |
| Zhipu Coding Plan       | `ZHIPU_API_KEY`, `ZHIPU_CODING_PLAN_API_KEY`           | A malformed fallback login shows as an auth error. |

## Provider setup notes

If something below does not work, see [Provider fixes](troubleshooting.md#provider-fixes).

<a id="github-copilot"></a>

### GitHub Copilot

**Personal quota** works automatically from your OpenCode Copilot login. GitHub.com uses `api.github.com`; a GHE.com login uses the `enterpriseUrl` saved with that login and calls `api.<enterprise-host>`.

`<plan> | usage needs billing token` means GitHub reported your plan but no usage for your login: normal for Business and Enterprise seats, whose usage comes from the organization's pool, and not a sign you are out of credits. The token below shows real numbers.

**Organization and enterprise billing** need a separate token with billing access. Create `copilot-quota-token.json` in the OpenCode config folder shown by `opencode debug paths`. Example for a personal Copilot Max plan:

```json
{
  "token": "github_pat_REPLACE_ME",
  "tier": "max",
  "username": "your-github-login"
}
```

- Tiers: `free`, `student`, `pro`, `pro+`, `max`, `business`, and `enterprise`.
- A configured token always wins. It never falls back to, or borrows the host from, your OpenCode login.
- An annual Pro or Pro+ plan that stayed on request-based billing after June 1, 2026 adds `"billingModel": "legacy_premium_requests"`; its totals come from the tier, and its percentage and reset are calculated locally.

<details>
<summary><strong>Organization and enterprise setup</strong></summary>

| Billing scope | Required config                                         | Token permission                                                                        |
| ------------- | ------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Personal      | `tier` and optional `username`                          | Fine-grained PAT with **Plan: read**, GitHub App user token, or supported classic token |
| Organization  | `tier: "business"`, `organization`, optional `username` | **Organization administration: read**; user, installation, or authorized classic token  |
| Enterprise    | `tier: "enterprise"`, `enterprise`, optional filters    | Classic PAT held by an enterprise admin or billing manager                              |

Organization example (for an enterprise, use `"tier": "enterprise"`, add `"enterprise": "your-enterprise"`, and `organization` becomes an optional filter):

```json
{
  "token": "github_pat_REPLACE_ME",
  "tier": "business",
  "organization": "your-org",
  "username": "optional-user-filter",
  "enterpriseUrl": "your-company.ghe.com"
}
```

- Omit `enterpriseUrl` for GitHub.com. For GHE.com, use only the hostname or a host-only HTTPS URL such as `https://your-company.ghe.com`. Paths, queries, fragments, ports, userinfo, wildcards, `api.` prefixes, IP/localhost values, HTTP URLs, and non-`.ghe.com` domains are rejected before any request.
- GitHub does not allow fine-grained PATs or GitHub App tokens for enterprise billing reports.

</details>

<a id="anthropic-claude"></a>

### Anthropic (Claude)

OpenCode's Anthropic login is enough: each `anthropic` login is asked at Anthropic's OAuth usage endpoint (a good reply is reused for up to a minute), and an expired one shows "Sign in again". Claude Code is optional. A placeholder login from an auth plugin such as `@cortexkit/opencode-anthropic-auth` is skipped; quota then needs a Claude Code login. Without an OpenCode Anthropic login, quota comes from Claude Code itself or from Anthropic's usage endpoint with Claude Code's credentials (macOS Keychain, then `.credentials.json` in `CLAUDE_CONFIG_DIR`, or else in `~/.claude`). When Anthropic rejects an OpenCode login, `/quota_status` shows whether Claude Code and its credentials still work. Openchamber's `claude-code` uses Claude Code's own login. OpenCode's `claude-agent` checks each folder in the provider's or models' `settings.configDir` (a path or list of paths) as a separate account. A model can use `null` or `[]` to select `CLAUDE_CONFIG_DIR` or, when unset, `~/.claude`. With multiple folders, `~/.claude` is labeled `default`. Other labels use the folder name without leading dots, shortened when needed, with parent names or numbers to distinguish duplicates. To use Claude Code, install it and sign in:

```bash
claude auth login
claude auth status
```

OpenCode Quota runs `claude` from OpenCode's `PATH`, or else the first working one of `~/.claude/local/claude`, `~/.local/bin/claude`, `/opt/homebrew/bin/claude`, and `/usr/local/bin/claude` (not on Windows). If Claude lives elsewhere, or on Windows when `claude` is not on OpenCode's `PATH`, set `providers.anthropic.binaryPath`. `/quota_status` shows the one it ran as `binary_path`.

To reduce rate limits, automatic checks wait at least **5 minutes** between requests, including after a model turn or a limit error. A longer `providers.checking.minIntervalMs`, a longer wait requested by Anthropic or repeated failures can extend the wait. OpenCode processes sharing a snapshot reuse the same saved login's rows and retry time. On Windows, saving the login's rows requires a private identity key on local NTFS storage. If the key can't be protected, only the timing survives a restart.

Manual refresh and `/quota_status` check immediately. The one-minute reply cache and Anthropic's rate limits still apply.

A plan without a weekly limit, such as Enterprise, shows the 5h row and no Weekly row.

<a id="cursor"></a>

### Cursor

Use companion plugin [`cursor-opencode-provider`](https://github.com/oakimov/cursor-opencode-provider#readme). Add its OpenCode 2 entry **before** `@slkiser/opencode-quota` in `opencode.json`:

```jsonc
{
  "plugin": ["cursor-opencode-provider/plugin/opencode2", "@slkiser/opencode-quota"],
}
```

Restart OpenCode, run `/connect`, choose **Cursor**, then sign in with **Cursor account (browser login)** or paste an **API key** from [cursor.com/settings](https://cursor.com/settings). A `CURSOR_API_KEY` environment variable also works. OpenCode 1 plugins such as `@playwo/opencode-cursor-oauth` and `@rama_nigg/open-cursor` do not run on OpenCode 2; replace them with this entry.

Cursor estimates the current billing cycle from local OpenCode history using automatic pricing. Model prices configured in OpenCode apply only to Usage reports. It uses Cursor's own rates for Auto, Composer, Grok 4.5–4.7, Claude Fable 5.2, DeepSeek V4.1 Flash, GPT-5.6 Sol and supported Fast models. Other supported models use models.dev prices. Cache writes cost nothing unless Cursor publishes a rate.

Requests above a model's base pricing limit have no price. The limit counts input and cached tokens and varies by model (100k for Claude Haiku 5.5, 200k for Claude Sonnet 4 and Gemini 3.1 Pro, 256k for Grok 4.7, 272k for tiered GPT models). Gemini 3.6 Flash, GLM 5.3 Flash, Muse, `claude-sonnet-4-1m`, `grok-4.7-1m` and `grok-4.7-500k` also have no price.

- With every request priced and a **Plan** or **Included API budget** set under Cursor on the Providers tab, it shows an **API budget** percentage; without one, **API spend**. With any unpriced request, it shows only **Known API spend**, never a percentage or a total.
- **Billing day** sets the cycle's first day; unset, the cycle is the local calendar month.

<a id="alibaba-coding-plan"></a>

### Alibaba Coding Plan

The Coding Plan is a separate subscription, read by the same Alibaba Cloud Model Studio CLI and the same console session as the Alibaba Token Plan.

```bash
npm install -g bailian-cli
bl auth login --console
```

- It runs `bl usage coding-plan --output json`, which needs the console token. An API Key (AK/SK) signs in to the console too: `bl auth login --open-api --access-key-id <id> --access-key-secret <secret>` mints a CLI access token from it, validates it and saves both. From `bailian-cli` 2.8.0 the same AK/SK can come from the environment instead: `BAILIAN_ACCESS_KEY_ID` with `BAILIAN_ACCESS_KEY_SECRET`, or `ALIBABA_CLOUD_ACCESS_KEY_ID` with `ALIBABA_CLOUD_ACCESS_KEY_SECRET`.
- It reports three request windows: `5h`, `Weekly` and `Monthly`, keyed `five_hour`, `weekly` and `monthly`. The quota is **requests**, so a row shows the percent left, the requests used, the limit and the reset time.
- A window the console reports no quota for has no row: the plan does not cover it, or its limit is 0.
- An account without a Coding Plan subscription prints `{}`: no rows and no error.
- It answers to `alibaba-coding-plan` and to the aliases `alibaba` and `alibaba-coding-plan-cn`. `providers.off` resolves synonyms, so `providers.off: ["alibaba"]` switches the Coding Plan off, not the Token Plan.
- OpenCode Quota never installs `bl`, opens a login, reads console cookies, or runs a custom command.

<a id="alibaba-token-plan"></a>

### Alibaba Token Plan

This is separate from Alibaba Coding Plan, and read by the same `bl` CLI:

```bash
npm install -g bailian-cli
bl auth login --console
```

OpenCode Quota runs two commands, each with its own sign-in. They are independent: setting up one still runs the other, and a half that was never set up reports nothing at all.

- **Personal** (one row per quota window, `alibaba-token-plan.personal.monthly`) runs `bl usage token-plan --output json` and needs the same **console** token (an API Key can mint one too, see [Coding Plan setup](#alibaba-coding-plan)).
- It reports every window `bl` sends, one row each with the percent of that window left. Five windows keep their standard ids: `per1Hour` is `alibaba-token-plan.personal.hour`, `per5Hour` is `…personal.five_hour`, `per1Day` is `…personal.day`, `per1Week` is `…personal.weekly` and `per1Month` is `…personal.monthly`. Any other window is named by its count and unit: `per2Day` is `alibaba-token-plan.personal.2_day` (label `2d`), `per3Hour` is `…personal.3_hour` (label `3h`). A window the reply does not carry has no row.
- A window the reply reports no quota for has no row either: it carries no usage ratio. `/quota_status` says so in `window_hint`, and when other windows do have rows, `no_data_windows` lists the ones without.
- **Team seats** (one `Credits` row per seat, `alibaba-token-plan.team.<slug>`) run `bl token-plan list-seats --status NORMAL --query-assigned true --page-size 100 --output json` and need **API Key** (AK/SK) credentials: `bl auth login --open-api`, or either environment pair above. Each seat shows the credits left in its billing cycle, out of the cycle total, and the percent of that grant left.
- Without the AK/SK no team row is reported; the personal row still is. A seat whose status is not `NORMAL` has no row by design.
- Neither command carries a region or account, so you see the plan `bl` is signed in to. `bl auth status` says which account, region and site that is.
- One id reports it: `alibaba-token-plan`, and `alibaba-token-plan-cn` is another name for the same CLI, so a config that names it keeps working for provider selection and for `providers.off`.
- Its rows are saved and shared between OpenCode windows, keyed to the account the CLI reports.
- `bl` must be in an absolute folder on the [service `PATH`](troubleshooting.md#service-environment). A native `bl` runs directly; npm's `bl.cmd` shim and bun's global `bl.exe` shim are run with the `node` on that `PATH`; other launchers are refused.
- Cookie-based console scraping is not supported. After switching the CLI's console account, restart OpenCode or wait for the next live check.

OpenCode Quota's Google integrations use independent community companion plugins. They are not endorsed by Google.

<a id="google-agy-quick-setup"></a>

### Google AGY

For the current Antigravity CLI companion, use [Google AGY (ACP)](#google-agy-acp). Models under `agy` use the same Google AGY rows and settings as `google-agy`.

For legacy OpenCode sign-ins, use a build of [`@anthonyhaussman/opencode-agy-auth`](https://github.com/anthonyhaussman/opencode-agy-auth) that provides `google-agy` and its OAuth client, such as `1.5.8-alpha.0`. Add the companion **before** `@slkiser/opencode-quota` in `opencode.json`, then choose **Antigravity CLI (OAuth)** when signing in.

```bash
opencode auth login google-agy
```

- It shows the companion's grouped weekly and five-hour windows for each account. AGY logins copied from OpenCode 1 keep working.
- Sign-ins made with [`opencode-antigravity-auth`](https://github.com/NoeFabris/opencode-antigravity-auth) (stored under `google`) show here too, and Gemini CLI skips them. A sign-in copied from OpenCode 1 counts once its account has been in that plugin's `antigravity-accounts.json` while OpenCode runs. The companion above is still needed for its OAuth client.
- If the login has no project id, set `OPENCODE_AGY_PROJECT_ID`, or `providers.google-agy.settings.projectId` in [OpenCode config](troubleshooting.md#opencode-config-files) (the OpenCode 1 form `provider.google-agy.options.projectId` also works).

<a id="google-agy-acp"></a>

### Google AGY (ACP)

Sign in with Google in the Antigravity CLI (`agy`). With [`@anthonyhaussman/opencode-agy-auth`](https://github.com/anthonyhaussman/opencode-agy-auth) on OpenCode 2.4 or later, run `opencode auth login google-agy-acp` and choose **Google login**. OpenCode Quota checks the CLI account automatically when OpenCode lists `google-agy-acp`.

- **CLI only** — Set `OPENCODE_QUOTA_AGY_CLI=1` in the [OpenCode service environment](troubleshooting.md#service-environment) to show these rows without the companion when legacy Google AGY sign-in is unavailable. The fallback is off by default.
- Put `agy` on the service `PATH` (on Windows, `%LOCALAPPDATA%\agy\bin\agy.exe` and `%USERPROFILE%\.local\bin\agy.exe` are also checked) or set `OPENCODE_AGY_PATH` to its absolute executable path outside the project (`.exe` on Windows). Restart OpenCode after changing the environment.
- OpenCode Quota runs `agy usage --json` ([available since 1.5.22](https://antigravity.google/docs/cli/commands/usage/)) and falls back to `agy -p /usage --output-format json` on older CLI versions. Weekly and five-hour limits belong to the CLI login, which can differ from an OpenCode API key or Vertex AI account. Quota keeps these rows in memory only.

<a id="gemini-cli"></a>

### Gemini CLI

Gemini CLI works only with Gemini Code Assist Standard or Enterprise (organization) accounts. Google ended personal Gemini Code Assist accounts (individual, AI Pro, and AI Ultra) on 2026-06-18; see [Google's notice](https://developers.google.com/gemini-code-assist/docs/deprecations/code-assist-individuals). Personal Google users should use [Google AGY](#google-agy-quick-setup).

Use companion plugin [`opencode-gemini-auth`](https://github.com/jenslys/opencode-gemini-auth#readme) 2.x, which supports OpenCode 2. Add it **before** `@slkiser/opencode-quota` in `opencode.json`, then sign in once and choose **OAuth with Google (Gemini CLI)**:

```bash
opencode auth login google
```

Quota checks `google-gemini-cli` when it finds it.

<a id="command-code"></a>

### Command Code

Shows the **5h** and **Weekly** quota and reset times. Uses the `commandcode` key saved in OpenCode, or see [API keys](#api-keys). Organization logins read that organization's limits.

<a id="deepseek"></a>

### DeepSeek

Shows your account balance: one **Total balance** row per currency, never added up or converted (detailed output adds **Granted balance** and **Topped-up balance**), or the API's availability status when there is no valid balance. DeepSeek has no reset window, so there is no percentage. Key: `DEEPSEEK_API_KEY`, or see [API keys](#api-keys).

<a id="kimi-code"></a>

### Kimi Code

Each regional plan has its own key and host. A key is sent only to its own host, and a failed request is never retried on the other one.

- **Kimi Code (Global)** uses `api.kimi.ai`. Key order: `kimi-code-plan-global` API-key login saved in OpenCode 2 → `KIMI_GLOBAL_API_KEY` → `provider.kimi-code-plan-global.options.apiKey` in OpenCode config.
- **Kimi Code (CN)** uses `api.kimi.com`. Key order: an API-key login saved in OpenCode 2 under `kimi-code-plan-cn`, `kimi-for-coding`, `kimi-code`, or `kimi` → `KIMI_CN_API_KEY` → `KIMI_API_KEY` → `KIMI_CODE_API_KEY` → OpenCode config under those same ids. The legacy ids `kimi-for-coding`, `kimi-code`, and `kimi` belong to the CN plan.

<a id="xiaomi-mimo"></a>

### Xiaomi MiMo

Reads the signed-in dashboard API: a **Monthly quota** of tokens and the account's balances.

Use exactly one trusted credential source. The environment variable wins:

```bash
export MIMO_USAGE_COOKIE='mimo-mi-st_serviceToken=...; userId=...'
```

Or create the user/global file `opencode-quota/mimo.json` (usually `~/.config/opencode/opencode-quota/mimo.json`), never in a repository:

```json
{
  "cookie": "mimo-mi-st_serviceToken=...; userId=..."
}
```

To copy the cookie:

1. Sign in at [Xiaomi MiMo](https://mimo.mi.com/platform).
2. Open the browser Developer Tools, then **Network**.
3. Refresh the dashboard and select the `/platform/api/v1/balance` request.
4. Copy its **Request Headers → Cookie** value into the variable or file above.

- Include `userId` and `mimo-mi-st_serviceToken`. Only these and the optional `mimo-mi-st_ph` and `mimo-mi-st_slh` cookies are sent. Older sessions can use the `api-platform_` prefix for all three session cookies.
- The value may start with `Cookie:`. Line breaks, duplicate session cookies and mixed prefixes are rejected.
- An invalid variable or a higher-priority `mimo.json` blocks lower-priority sources instead of falling back.

<a id="ollama-cloud"></a>

### Ollama Cloud

Create an Ollama API key, then set `OLLAMA_API_KEY` (or see [API keys](#api-keys)). Credit plans show a **Monthly** row, older plans **Session** and **Weekly** rows, and **Purchased** shows unexpired purchased credits. The `OLLAMA_USAGE_COOKIE`, `ollama-cloud.json` and `ollama-usage/config.yaml` cookie setups are not read.

<a id="openai-and-xai"></a>

### OpenAI and xAI

- **OpenAI** shows ChatGPT quota with a Codex login. In `/connect` → OpenAI, choose **Codex browser (legacy)** or **Codex device code (legacy)**. Stored API keys show "ChatGPT quota unavailable for API key". OpenAI rejects **Sign in with ChatGPT** tokens on its usage endpoint, so those logins show "ChatGPT quota unavailable for Sign in with ChatGPT" by default.
- **Rate limit resets** — Turn on **Providers → OpenAI → Rate limit resets** to see how many manual resets each login has left. In **Customize**, choose **OpenAI resets** separately for the sidebar and status line. **Limits** lists all available expiration times in local time. Only a positive count triggers an extra read-only request. If dates are unavailable, the count still shows. A missing count hides the row; zero stays visible. Checking never consumes a reset.
- **Sign in with ChatGPT and Codex CLI** — Switch on **Codex CLI quota** under OpenAI in the TUI's Providers tab or **OpenAI Codex CLI quota** under **Settings → Quota → Providers → OpenAI** in Desktop (`providers.openai.codexCliSource`). OpenCode Quota reads the CLI's `$CODEX_HOME/auth.json` (default `~/.codex/auth.json`) and uses its access token only to check ChatGPT quota. OpenCode Quota never writes or renews that sign-in. With the switch off, the file is never read and `/quota_status` shows `codex_cli_state: off` for a Sign in with ChatGPT login.
  - When both account IDs match (`same`), the rows name the source, for example **OpenAI (Codex CLI, Plus)**. The compact status line shows **Codex CLI**. A different account (`different`) gets no CLI quota. Run `codex login` to switch accounts.
  - If either account ID is missing (`unknown`), the CLI quota appears only for a single **Sign in with ChatGPT** login, under the CLI name without the OpenCode alias. With multiple OpenAI logins, including inactive logins and API keys, only verified matches get CLI quota. An API key never uses the CLI.
  - `/quota_status` shows the file label, state, account comparison for the first **Sign in with ChatGPT** login (active first), and expiry when known. A missing file shows `codex_cli_state: missing`. If the sign-in changes during a check, refresh quota to check the new sign-in. Run `codex login` if the CLI sign-in is missing, expired or rejected.
- **Codex credits:** the existing OpenAI usage request also supplies `openai.codex_credits`; no extra login or request is needed. The reported balance keeps its full precision; displays round it to two decimal places (`1,250.50`). A positive balance that rounds to zero shows `<0.01`. The row shows only when OpenAI reports credits for the account: unlimited shows **Unlimited credits**, a malformed balance shows **No data**, and only an explicit zero shows zero. Credits accompany the selected OpenAI window in the status line; **one** detail shows the first item. Normal row hiding, renaming, ordering and paging settings apply. Failed refreshes keep the last balance with a warning.
- **xAI:** reads OpenCode's xAI login and shows its Weekly window. A lookup of at most 2 seconds labels the plan xAI Lite, xAI SuperGrok or xAI Heavy; when it fails or the plan is unknown, the label is xAI SuperGrok.

<a id="claude-api"></a>

### Claude API

Claude API is opt-in and shows the selected Claude Console API organization's prepaid balance.
It is separate from the Claude subscription provider and its extra-usage allowance.

1. Sign in to [Claude Console](https://platform.claude.com) in your own browser.
2. In developer tools, open **Application** (or **Storage**) → **Cookies** → `https://platform.claude.com` and copy the `sessionKey` cookie value.
3. Set the environment variable in the shell that starts the OpenCode server, then restart OpenCode:

```sh
export ANTHROPIC_CONSOLE_COOKIE='sessionKey=YOUR_SESSION_KEY'
```

The raw cookie value also works; a full cookie header retains only `sessionKey`.
Treat the cookie as a password. OpenCode Quota reads only the supplied value.

With one API organization, selection is automatic. With several, set the exact organization name or UUID:

```sh
export ANTHROPIC_CONSOLE_ORGANIZATION='Your API organization name'
```

The name must identify exactly one accessible API organization; a UUID resolves duplicate names.
Chat-only organizations are ignored; a session with no API organization shows **No active plan**. An ambiguous selection, or one that matches no API organization, asks for the environment variable.
The provider reads the undocumented Console organizations and prepaid-credits endpoints; billing access is required.
A rejected or expired session requires a fresh cookie. A billing-access error requires the organization's owner to grant access.
Changing the cookie or organization isolates the cached balance. A failed refresh keeps the last balance with a warning.
Only an explicit valid zero shows zero; a missing or malformed balance shows **No data**.

<a id="openrouter"></a>

### OpenRouter

Reads your OpenCode API key. A limited key shows the budget's percentage left; an unlimited key shows **This month**'s spend, or the all-time **Spend** when OpenRouter reports no monthly figure.

<a id="opencode-go"></a>

### OpenCode Go

If you are signed in to the OpenCode Console in OpenCode 2, Go first asks the Console (`/api/go/status`). If you are not signed in, the sign-in fails, or that call fails, it uses the official `https://opencode.ai/zen/go/v1/usage` API with your API key.

API key order:

1. An `opencode-go` API-key login saved in OpenCode 2 (`opencode.db`). `opencode auth login opencode-go` creates it.
2. A legacy `opencode` API-key login, when no `opencode-go` login exists.
3. `OPENCODE_API_KEY`
4. OpenCode config: `provider.opencode-go.options.apiKey`
5. OpenCode config fallback: `provider.opencode.options.apiKey`

- Go shows when OpenCode lists `opencode-go` (an account with Go access) or one of the API keys above is set; a Console sign-in without Go adds no Go line.
- Go shows **Five-hour**, **Weekly** and **Monthly**; a window the API reports as `rate-limited` shows as 0% left. When the Console reports no Go subscription, no Go rows appear.
- `OPENCODE_GO_WORKSPACE_ID`, `OPENCODE_GO_AUTH_COOKIE` and the `opencode-quota/opencode-go.json` file are not read and cannot be converted to an API key.

<a id="opencode-zen"></a>

### OpenCode Zen

Zen uses your OpenCode Console sign-in from OpenCode 2; no cookie or workspace ID is needed.

1. Run `opencode auth login opencode`, sign in to the Console in your browser, and pick the organization to track.
2. To track another organization, sign in again and pick it. With several saved sign-ins, `opencode auth switch opencode` picks the active one.
3. Check it with `/quota_status` in OpenCode, or `opencode-quota status` in a terminal.

- An OpenCode API key alone is not a Console sign-in. Inside OpenCode an expired sign-in is refreshed; the terminal command does not refresh it.
- **Monthly budget** is your member budget in the Console when Zen can use it, else the Console credit limit plus this month's usage. `providers.opencode.monthlyLimitUsd` (Providers tab: **Monthly budget**) overrides both. `/quota_status` shows `member_budget_note` when a member budget can't be used.
- **Auto-reload** is an extra row (Layout → All places → **Extra rows**), and so is **Balance** when there is a budget. If a route other than the balance fails, Zen still shows the rows that don't need it.
- The `opencode-quota/opencode.json` file and the `OPENCODE_WORKSPACE_ID` / `OPENCODE_AUTH_COOKIE` variables are not read.
