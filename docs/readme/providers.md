[← Back to README](../../README.md)

# Providers

## On this page

| Find                                 | Go to                                                                                                                                                                                                                 |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Provider support                     | [Pre-configured providers](#pre-configured-providers) · [Custom providers](#custom-providers)                                                                                                                         |
| Billing, API key, or dashboard setup | [GitHub Copilot](#github-copilot) · [DeepSeek](#deepseek) · [Kilo Gateway](#kilo-gateway) · [Xiaomi MiMo](#xiaomi-mimo) · [Ollama Cloud](#ollama-cloud) · [OpenCode Go](#opencode-go) · [OpenCode Zen](#opencode-zen) |
| CLI or companion-plugin setup        | [Anthropic](#anthropic-claude) · [Cursor](#cursor) · [Alibaba Personal Token Plan](#alibaba-personal-token-plan) · [Google AGY](#google-agy-quick-setup) · [Gemini CLI](#gemini-cli) |

## Pre-configured providers

Most providers work automatically. `Automatic` means OpenCode Quota reuses the credential saved through OpenCode's `/connect`. If a provider has a “Needs setup” link, open that setup note only if you use that provider. Providers can appear in both audience sections when the vendor supports both.

### American providers

<details open>
<summary><strong>Personal</strong></summary>

| Provider           | Auth/setup                             | Data from          | Reports            |
| ------------------ | -------------------------------------- | ------------------ | ------------------ |
| Anthropic (Claude) | [Needs setup](#anthropic-claude)       | Local CLI/OAuth    | Quota              |
| Chutes AI          | Automatic                              | Remote API         | Quota              |
| Cursor             | [Needs setup](#cursor)                 | Local estimate     | Budget and spend   |
| GitHub Copilot     | Automatic                              | Remote API         | Budget and usage   |
| Google AGY         | [Needs setup](#google-agy-quick-setup) | Remote API         | Quota              |
| Kilo Gateway       | Automatic                              | Remote API         | Quota and balance  |
| NanoGPT            | Automatic                              | Remote API         | Quota and balance  |
| Ollama Cloud       | Automatic                              | Remote API         | Quota and balance  |
| OpenAI             | Automatic                              | Remote API         | Quota              |
| OpenCode Go        | Automatic                              | Remote API         | Quota              |
| OpenCode Zen       | [Needs setup](#opencode-zen)           | Remote API         | Budget and balance |
| OpenRouter         | Automatic                              | Remote API         | Budget and spend   |
| Synthetic          | Automatic                              | Remote API         | Quota              |
| xAI                | Automatic                              | Remote API         | Quota              |

</details>

<details>
<summary><strong>Business / Enterprise</strong></summary>

| Provider                | Auth/setup                             | Data from          | Reports            |
| ----------------------- | -------------------------------------- | ------------------ | ------------------ |
| Anthropic (Claude)      | [Needs setup](#anthropic-claude)       | Local CLI/OAuth    | Quota              |
| Chutes AI               | Automatic                              | Remote API         | Quota              |
| Cursor                  | [Needs setup](#cursor)                 | Local estimate     | Budget and spend   |
| Gemini CLI              | [Needs setup](#gemini-cli)             | Remote API         | Quota              |
| GitHub Copilot          | [Needs setup](#github-copilot)         | Remote API         | Budget and usage   |
| Google AGY              | [Needs setup](#google-agy-quick-setup) | Remote API         | Quota              |
| NanoGPT                 | Automatic                              | Remote API         | Quota and balance  |
| OpenAI                  | Automatic                              | Remote API         | Quota              |
| OpenCode Zen            | [Needs setup](#opencode-zen)           | Remote API         | Budget and balance |
| OpenRouter              | Automatic                              | Remote API         | Budget and spend   |
| Synthetic               | Automatic                              | Remote API         | Quota              |
| xAI                     | Automatic                              | Remote API         | Quota              |

Business placement describes vendor plan availability. Except for configured Copilot organization/enterprise billing, current integrations generally report one signed-in account, seat, API key, or workspace.

</details>

### Chinese providers

<details open>
<summary><strong>Personal</strong></summary>

| Provider                      | Auth/setup                                                          | Data from      | Reports            |
| ----------------------------- | ------------------------------------------------------------------- | -------------- | ------------------ |
| Alibaba Coding Plan           | Automatic                                                           | Local estimate | Quota              |
| Alibaba Personal Token Plan   | [Needs setup](#alibaba-personal-token-plan)                         | Official CLI   | Quota              |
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

| Provider                 | Auth/setup | Data from  | Reports |
| ------------------------ | ---------- | ---------- | ------- |
| Kimi Code                | Automatic  | Remote API | Quota   |
| Kimi Code (CN)           | Automatic  | Remote API | Quota   |
| MiniMax Token Plan       | Automatic  | Remote API | Quota   |
| MiniMax Token Plan (CN)  | Automatic  | Remote API | Quota   |
| Zhipu Coding Plan        | Automatic  | Remote API | Quota   |

These vendors offer team or business plans, but the current integrations report only the configured member API key rather than organization-wide usage.

</details>

Kimi plans are region-bound: **Kimi Code** uses `api.kimi.ai`, while **Kimi Code (CN)** uses `api.kimi.com`. A key is sent only to its selected regional host. Legacy provider ids `kimi-for-coding`, `kimi-code`, and `kimi` belong to the CN plan.

The friendly `Quota` label covers quota and rate-limit windows; JSON distinguishes them.

### Rich accounting rows

OpenCode Zen, NanoGPT, Xiaomi MiMo, Kilo Gateway, DeepSeek, and Cursor use provider-neutral accounting rows. Quota, rate limit, budget, usage, spend, remaining credits, and account balance stay separate: a balance is not remaining allowance, and spend is not a budget percentage.

Root `accountingDetail` defaults to `"summary"`. Set it to `"detailed"` to admit supplementary balance/status/spend rows and fuller percentage basis where the surface has room. `formatStyle` still controls window selection, while `percentDisplayMode` controls used-versus-remaining percentage direction. Narrow and compact surfaces may omit lower-priority detail.

Structured currency rows use explicit uppercase codes such as `USD 12.50` or `CNY 8.25`. OpenCode Quota does not convert, combine, or choose a preferred currency.

xAI reads OpenCode's existing xAI OAuth login and reports its single Weekly quota window. The credits endpoint remains authoritative for quota; a best-effort subscriptions lookup labels recognized plans as xAI Lite, xAI SuperGrok, or xAI Heavy. If subscription metadata is unavailable or unrecognized, the quota remains visible under the xAI SuperGrok label.

### Runs out projection evidence

The optional `quotaProjection: "runway"` estimate is intentionally limited to fixed windows with trustworthy start, observation, end/reset, and full-reset evidence. Labels such as Five-hour, Weekly, Monthly, or RPM never make a row eligible by themselves.

- **OpenAI:** recognized 5-hour, weekly, or monthly rate-limit API windows with `limit_window_seconds` and an exact reset. Individual spend-control rows, code-review rows, and unknown durations are excluded.
- **xAI:** credits responses with both explicit `currentPeriod.start` and `currentPeriod.end` around the observation. A billing-end fallback without a period start is excluded.
- **Cursor:** included API budget when `cursorBillingCycleStartDay` defines the cycle. The unconfigured calendar-month fallback, partial/unknown model spend, and spend-only rows are excluded.
- **Configured local estimates:** `utc-day` request percentages and priced budget percentages. Every `rolling` window and unpriced value row is excluded.

Other providers and window shapes remain unchanged. The estimate uses the average use since the fixed window began, not a recent-rate trend. Exact reset remains separate; **lasts past reset** means the linear exhaustion instant is at or beyond that reset.

OpenRouter reads the existing OpenCode API key and calls OpenRouter's current-key endpoint. Limited keys show used budget and the remaining percentage; unlimited keys show spend. It does not invent a reset time. `/quota_status` includes an `openrouter:` section with the trusted key source and the live probe result.

## Custom providers

Custom providers can report quota, rate limit, usage, spend, budget, balance, or status.

Run the guided setup:

```bash
npx @slkiser/opencode-quota@4 provider add
```

It asks only how the provider works, previews the exact global config change, and asks before writing. It does not ask for a response body, credential, or secret value.

A custom provider can use:

- **Remote API:** real quota data from a supported endpoint.
- **Local estimate:** request counts and optional spend estimates from OpenCode's local data.

Definitions run automatically when provider selection is set to `auto`. If you choose providers manually, the list must include `quota-providers` plus every built-in provider you still want.

OpenRouter is built in. A custom OpenRouter definition is still useful when you need a different endpoint or display label.

See [Configuration](configuration.md#custom-providers) for a complete config example.

<details>
<summary><strong>Remote API response rules</strong></summary>

`mode: "remote-api"` accepts three formats:

- `quota-v1` reads the standard OpenCode Quota envelope.
- `json-v1` maps fields from a strict JSON response through a declarative adapter.
- `openrouter-key-v1` reads OpenRouter's key response.

A `quota-v1` response looks like this:

```json
{
  "version": "quota-v1",
  "entries": [
    {
      "kind": "percent",
      "name": "Requests",
      "resultType": "quota",
      "percentRemaining": 42,
      "label": "Daily:",
      "right": "58/100"
    },
    {
      "kind": "value",
      "name": "Spend",
      "resultType": "spend",
      "value": "$12.50"
    }
  ]
}
```

For `json-v1`, the guided command builds the existing adapter schema one field at a time. It asks for literal property segments, compatible metric sources, and optional units and timestamps. This persisted-config example maps `remaining`, `limit`, and `status` fields from one response object:

```json
{
  "mappings": [
    {
      "resultType": "quota",
      "name": "Requests",
      "label": "Daily:",
      "unit": "requests",
      "unitPosition": "suffix",
      "metric": {
        "type": "remaining-limit",
        "remaining": { "path": ["remaining"] },
        "limit": { "path": ["limit"] }
      }
    },
    {
      "resultType": "status",
      "name": "Status",
      "metric": {
        "type": "status",
        "value": { "path": ["status"] }
      }
    }
  ]
}
```

Adapter rules:

- An adapter has an optional `rowsPath` and 1–16 `mappings`. Without `rowsPath`, an object is one row and an array contains the rows. Selected arrays contain 1–100 rows, responses allow at most 32 container levels, and at most 1,600 row/mapping candidates are evaluated.
- Paths contain 1–8 literal own-property segments of 1–64 Unicode code points. Dots and brackets have no special meaning; array indexes and the exact segments `__proto__`, `prototype`, and `constructor` are rejected.
- Adapter input is limited to 8 container levels, 128 objects, 384 object properties, and 640 array elements. Static names and labels contain 1–80 code points, units 1–32, and status/display output at most 160; a provider-prefixed entry name also cannot exceed 160.
- Metric types are `percentage`, `used-limit`, `remaining-limit`, `spend-budget`, `remaining-budget`, `value`, and `status`. Calculations are fixed; formulas and fallback parsing are not supported.
- Numeric sources use exactly one `path` or `literal`, must be finite with absolute magnitude at most `1e15`, and distinguish zero from missing or `null`. Path sources may use `divideBy` with `100`, `1000`, or `1000000`.
- Timestamp sources require `iso-8601`, `unix-seconds`, or `unix-milliseconds`. ISO input requires a time zone, allows 1–3 fractional digits and offsets through `±14:00`, and every normalized instant must fall within years 1970–9999. Accepted timestamps are emitted as canonical UTC ISO strings.
- A bad mapping candidate is reported with fixed, redacted diagnostics while other valid candidates remain visible. At most 16 detailed errors plus one omission summary are retained. An adapter may produce at most 100 successful entries; producing a 101st rejects the response.

Metric compatibility and fixed output:

| `metric.type`      | Allowed `resultType`            | Percent or value output                                    |
| ------------------ | ------------------------------- | ---------------------------------------------------------- |
| `percentage`       | `quota`, `rate_limit`, `budget` | remaining: `percentage`; used: `100 - percentage`          |
| `used-limit`       | `quota`, `rate_limit`           | `(limit - used) / limit * 100`; right side is `used/limit` |
| `remaining-limit`  | `quota`, `rate_limit`           | `remaining / limit * 100`; right side is `remaining/limit` |
| `spend-budget`     | `budget`                        | `(budget - spend) / budget * 100`; right is `spend/budget` |
| `remaining-budget` | `budget`                        | `remaining / budget * 100`; right is `remaining/budget`    |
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

`unit` and `unitPosition` must appear together. Units are forbidden for `percentage` and `status`; prefix units render like `$2/$10`, while suffix units render like `2/10 tokens`.

**Never put secrets in adapter display configuration.** Static `name`, `label`, and `unit` fields and every `literal` can appear in the provider-add preview, written configuration, cache identity, rendered quota rows, or exports.

OpenCode Quota sends a fixed authenticated `GET`. The URL must use HTTPS, except for loopback testing. Redirects and URLs containing credentials, queries, or fragments are rejected. Responses must be JSON and are limited to 256 KiB. Standard envelopes and selected `json-v1` row arrays are limited to 100 rows.

</details>

<details>
<summary><strong>Local estimate rules</strong></summary>

`mode: "local-estimate"` counts matching completed OpenCode assistant requests. Each definition can have 1–16 windows.

- `utc-day` resets at UTC midnight.
- `rolling` uses `durationMinutes` and can be at most 366 days.
- Every window needs `requestLimit`.
- `usdBudget` is optional.

OpenCode Quota tries models.dev pricing first. Use `pricingModelMap` only when automatic matching cannot find one clear model. If any request cannot be priced, request counts remain visible and the budget percentage is unavailable.

State files live under `~/.local/state/opencode/opencode-quota/quota-providers/`.

</details>

<details>
<summary><strong>Credentials and safety</strong></summary>

Credentials are checked in this order:

1. The environment variable named by `apiKeyEnv`.
2. Trusted global `provider.<providerId>.options.apiKey`.
3. An API-key entry in OpenCode `auth.json`.

Project secrets are never read. Custom definitions cannot add scripts, methods, headers, templates, executable mappings, regular expressions, JSONPath, or automatic endpoint discovery.

`modelIds` only filters `onlyCurrentModel`. Use exact, case-sensitive model IDs without the outer provider prefix, or omit it to cover every model for the provider.

To tune Alibaba Coding Plan, use its reserved `alibaba-coding-plan` ID and maintained window shape. Do not add a duplicate normal provider block. Alibaba Personal Token Plan uses the reserved `alibaba-token-plan` ID and stays a separate official-CLI provider. Do not fold it into `alibaba-coding-plan`.

A custom model provider still needs its normal OpenCode provider/model config. `/connect` → **Other** stores its credential, not its model setup.

`/quota_status` shows safe setup details and state paths without showing URLs, keys, headers, response bodies, counter contents, or raw errors.

</details>

## Provider setup notes

<a id="github-copilot"></a>

### GitHub Copilot

Personal quota works automatically from your OpenCode-managed Copilot OAuth login. GitHub.com uses `api.github.com`; a GHE.com login uses the trusted `enterpriseUrl` stored with that OAuth credential and calls `api.<enterprise-host>`.

Organization and enterprise billing reports need a separate token with billing access. Create `copilot-quota-token.json` in the OpenCode config directory shown by:

```bash
opencode debug paths
```

For a personal Copilot Max plan:

```json
{
  "token": "github_pat_REPLACE_ME",
  "tier": "max",
  "username": "your-github-login"
}
```

Use a fine-grained personal access token with **Plan: read**. Supported tiers are `free`, `student`, `pro`, `pro+`, `max`, `business`, and `enterprise`. A configured PAT is authoritative and never falls back to or borrows the hostname from OpenCode OAuth.

<details>
<summary><strong>Organization and enterprise setup</strong></summary>

Choose the setup that matches who pays for Copilot:

| Billing scope | Required config                                         | Token permission                                                                        |
| ------------- | ------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Personal      | `tier` and optional `username`                          | Fine-grained PAT with **Plan: read**, GitHub App user token, or supported classic token |
| Organization  | `tier: "business"`, `organization`, optional `username` | **Organization administration: read**; user, installation, or authorized classic token  |
| Enterprise    | `tier: "enterprise"`, `enterprise`, optional filters    | Classic PAT held by an enterprise admin or billing manager                              |

Organization example:

```json
{
  "token": "github_pat_REPLACE_ME",
  "tier": "business",
  "organization": "your-org",
  "username": "optional-user-filter",
  "enterpriseUrl": "your-company.ghe.com"
}
```

Omit `enterpriseUrl` for GitHub.com. For GHE.com, use only the enterprise hostname or a host-only HTTPS URL such as `https://your-company.ghe.com`. Paths, queries, fragments, ports, userinfo, wildcards, `api.` prefixes, IP/localhost values, HTTP URLs, and non-`.ghe.com` domains are rejected before any request.

Enterprise example:

```json
{
  "token": "ghp_REPLACE_ME",
  "tier": "enterprise",
  "enterprise": "your-enterprise",
  "organization": "optional-org-filter",
  "username": "optional-user-filter",
  "enterpriseUrl": "your-company.ghe.com"
}
```

GitHub does not allow fine-grained PATs or GitHub App tokens for enterprise billing reports.

</details>

<details>
<summary><strong>What Copilot reports</strong></summary>

OpenCode OAuth uses GitHub's undocumented internal `premium_interactions` snapshot. OpenCode Quota normally labels that source neutrally as **Copilot Premium Interactions** instead of assuming it is the same unit as public AI Credit billing. GitHub supplies the entitlement, remaining amount, optional percentage, unlimited state, and reset; for in-range snapshots the displayed used amount is calculated from entitlement minus remaining, and a percentage is calculated only when the snapshot omits one.

Once token-based billing usage passes the entitlement, GitHub reports a negative remaining amount plus a GitHub-reported `credits_used` AI-credit usage total. OpenCode Quota shows that reported total; if it is missing or invalid, usage falls back to entitlement minus remaining and is marked locally derived. The remaining percentage stays provider-reported and does not exceed 100% when over limit.

A personal PAT reads GitHub's public billing report for the current UTC calendar month. That API reports accounting usage, not a plan entitlement, remaining quota, or reset. Personal PAT output is therefore usage-only—for example, `Used 100 | Included 80 | Billed 20 ($0.20)`—with no locally supplied allowance, remaining percentage, or reset.

Organization and enterprise PAT reports use the same used/included/billed accounting fields at the configured payer scope. When GitHub returns an additional-usage budget, it appears as a separate **Copilot Additional Usage** row; its percentage compares billed spend with that budget and is not an included-credit allowance.

Token-based OAuth placeholder responses show the plan only. They do not invent usage, a denominator, or a percentage. A PAT report without a percentage is also expected and does not indicate missing data.

</details>

<details>
<summary><strong>Older annual Pro and Pro+ plans</strong></summary>

Use legacy premium requests only if an existing annual Pro or Pro+ plan stayed on request-based billing after June 1, 2026:

```json
{
  "token": "github_pat_REPLACE_ME",
  "tier": "pro+",
  "billingModel": "legacy_premium_requests",
  "username": "your-github-login"
}
```

Legacy premium-request totals come from the configured eligible tier. Their remaining percentage and next-month reset are local calculations, not fields returned by GitHub.

</details>

Official references: [AI Credit billing reports](https://docs.github.com/en/rest/billing/usage?apiVersion=2026-03-10), [billing budgets](https://docs.github.com/en/rest/billing/budgets?apiVersion=2026-03-10), [GHE.com REST hostnames](https://docs.github.com/en/enterprise-cloud@latest/rest/meta/meta), [individual AI Credit allowances](https://docs.github.com/en/copilot/concepts/billing/usage-based-billing-for-individuals), [organization and enterprise pools](https://docs.github.com/en/copilot/concepts/billing/usage-based-billing-for-organizations-and-enterprises), and [legacy annual plans](https://docs.github.com/en/copilot/reference/copilot-billing/request-based-billing-legacy/what-changed-with-billing).
<a id="anthropic-claude"></a>

### Anthropic (Claude)

OpenCode's existing Anthropic OAuth credential is sufficient; a separate Claude Code installation is not required. To use Claude Code as the local quota source and credential fallback, install it, authenticate it, and make sure `claude` is on your `PATH`:

```bash
claude auth login
claude auth status
```

If Claude lives at a custom path, set `anthropicBinaryPath` in `opencode-quota/quota-toast.json`.

When Claude Code does not expose quota windows itself, quota is read from Anthropic's OAuth usage endpoint using the first usable access token: OpenCode's own `anthropic` OAuth credential from `auth.json`, then Claude Code's credentials. `/quota_status` reports which store answered as `oauth_credential_source`.

When that OAuth response includes enabled Usage Credits with a numeric utilization, or else numeric used credits and monthly limit, quota displays show a separate monthly **Claude Usage Credits** group; missing or invalid credit data leaves the regular 5-hour and weekly rows unchanged.

A plan without a 5-hour limit, such as Ultra, shows the weekly row and no 5-hour row. A plan without a weekly limit, such as Enterprise, shows the 5-hour row and no weekly row.

If that response includes Anthropic's model-scoped Fable weekly window, OpenCode Quota shows it as a separate `Fable` row. The row is omitted when Anthropic does not return the window; OpenCode Quota does not infer eligibility from the account's plan name. See [Claude Fable models on your plan](https://support.claude.com/en/articles/15424964-claude-fable-models-on-your-plan) for Anthropic's current eligibility rules.

<a id="cursor"></a>

### Cursor

Use companion plugin [`@playwo/opencode-cursor-oauth`](https://github.com/PoolPirate/opencode-cursor#readme). Add it before `@slkiser/opencode-quota` in `opencode.json`, then authenticate once:

```bash
opencode auth login --provider cursor
```

Cursor estimates the current local billing cycle from OpenCode history. With complete model coverage and a positive configured/preset allowance, it shows an **API budget** percentage with used, limit, and remaining USD facts. If any Cursor model is unknown, it shows only **Known API spend** plus a partial-data issue; it never presents that partial spend as total account spend or a percentage. Without an allowance it shows **API spend**. **Auto+Composer spend** is supplementary and appears in detailed output when space allows.

Runs-out projection is available only when `cursorBillingCycleStartDay` explicitly anchors that fixed cycle. The ordinary local calendar-month fallback is not projection evidence.

<a id="alibaba-personal-token-plan"></a>

### Alibaba Personal Token Plan

This is a separate provider from Alibaba Coding Plan. It reads Personal Token Plan quota from the official Alibaba Cloud Model Studio CLI after you install and authenticate that CLI yourself:

```bash
npm install -g bailian-cli
bl auth login --console
```

OpenCode Quota runs only `bl usage token-plan --output json`. It does not install `bl`, open a login flow, read console cookies, or accept a custom command. macOS and Linux resolve `bl` from absolute PATH directories outside the workspace. On Windows, use WSL. Native Windows `bl.exe` and `.cmd` shims are not supported in this release.

Team plans, China-only `alibaba-token-plan-cn` runtimes, and cookie-based console scraping are out of scope. After you change the CLI's active console account, restart OpenCode or wait for the next live probe. `/quota_status` has an `alibaba_token_plan` live probe that stays separate from Alibaba Coding Plan diagnostics.

If you use manual provider selection, include `alibaba-token-plan` in `enabledProviders`.

OpenCode Quota's Google integrations use independent community companion plugins. They are not endorsed by Google.

<a id="google-agy-quick-setup"></a>

### Google AGY

Use companion plugin [`@anthonyhaussman/opencode-agy-auth`](https://github.com/anthonyhaussman/opencode-agy-auth). Add it before `@slkiser/opencode-quota` in `opencode.json`, then authenticate Google once:

Google AGY reports the companion's grouped weekly and five-hour quota windows for each account.

```bash
opencode auth login --provider google-agy
```

If you use manual provider selection, include `google-agy` in `enabledProviders`.

```jsonc
{
  "enabledProviders": ["google-agy"],
}
```

If the AGY auth entry does not include a project id, set `OPENCODE_AGY_PROJECT_ID` or `provider.google-agy.options.projectId`.

```jsonc
{
  "provider": {
    "google-agy": {
      "options": {
        "projectId": "your-google-cloud-project",
      },
    },
  },
}
```

<a id="gemini-cli"></a>

### Gemini CLI

Gemini CLI works only with Gemini Code Assist Standard or Enterprise (organization) accounts. Google ended personal Gemini Code Assist accounts (individual, AI Pro, and AI Ultra) on 2026-06-18; see [Google's notice](https://developers.google.com/gemini-code-assist/docs/deprecations/code-assist-individuals). Personal Google users should use [Google AGY](#google-agy-quick-setup).

Use companion plugin [`opencode-gemini-auth`](https://github.com/jenslys/opencode-gemini-auth#readme). Add it before `@slkiser/opencode-quota` in `opencode.json`, then authenticate Google once:

```bash
opencode auth login --provider google
```

If you use manual provider selection, include `google-gemini-cli` in `enabledProviders`.

<a id="deepseek"></a>

### DeepSeek

DeepSeek reads the current on-demand account balance from `GET https://api.deepseek.com/user/balance`. Summary shows each valid provider-reported **Total balance** as its own currency row. Detailed output can also show **Granted balance** and **Topped-up balance** for that currency. Currencies are never summed or converted. If no valid total balance exists, the provider shows the API's availability state instead; malformed individual decimals produce a partial-data issue rather than becoming zero.

Use one of these trusted API-key sources:

```bash
export DEEPSEEK_API_KEY="your-api-key"
```

Or put the key in trusted user/global OpenCode config, not repo-local config:

```jsonc
{
  "provider": {
    "deepseek": {
      "options": { "apiKey": "{env:DEEPSEEK_API_KEY}" },
    },
  },
}
```

If you use manual provider selection, include `deepseek` in `enabledProviders`.

<a id="nanogpt"></a>

### NanoGPT

NanoGPT reports provider-supplied **Daily quota** and **Monthly quota** percentages with available used, limit, and remaining request facts. Its current balance is a separate primary row: USD is used when available, otherwise a valid NANO balance is shown. USD and NANO are never combined. Subscription and balance requests can succeed independently, so valid rows remain visible with a partial-data issue when another endpoint fails.

<a id="kilo-gateway"></a>

### Kilo Gateway

Kilo Gateway checks the authenticated `kiloPass.getState` tRPC endpoint first. An active pass with positive total credits shows one **Credits** percentage with used, limit, and remaining USD facts plus the provider reset when available; it does not add a duplicate remaining-credits row. A zero-credit active pass shows one **Remaining credits** USD value and preserves the reset.

If the account has no active Kilo Pass, OpenCode Quota falls back to one provider-reported **Total balance** USD row. This balance-only path does not invent usage, quota percentages, or reset times. Base, usage, bonus, remaining, overage, and reset source values stay available in `/quota_status` and curated JSON `rawDetails`.

Create a Kilo Gateway API key in your personal profile, then set:

```bash
export KILO_API_KEY="your-api-key"
```

Credentials resolve in this order:

1. `KILO_API_KEY`
2. Trusted user/global OpenCode config: `provider.kilo.options.apiKey`
3. A strict `kilo` API-key entry in OpenCode `auth.json`: `{ "type": "api", "key": "..." }`

Project-local `opencode.json` and `opencode.jsonc` files are not read for this secret. The canonical OpenCode provider ID is `kilo`; if you use manual provider selection, include `kilo` in `enabledProviders`.

<a id="xiaomi-mimo"></a>

### Xiaomi MiMo

Xiaomi MiMo reads the signed-in dashboard API for one provider-reported **Monthly quota** with used/limit token facts plus optional **Total balance**, **Cash balance**, and **Gift balance** rows. Total balance is primary; cash and gift are supplementary and appear in detailed output when space allows. A valid provider currency code is preserved. When the provider supplies no currency, amounts are credits rather than an invented currency.

Use exactly one trusted credential source. The environment variable has priority:

```bash
export MIMO_USAGE_COOKIE='mimo-mi-st_serviceToken=...; userId=...'
```

Or create the trusted user/global OpenCode runtime file `opencode-quota/mimo.json` (commonly `~/.config/opencode/opencode-quota/mimo.json`):

```json
{
  "cookie": "mimo-mi-st_serviceToken=...; userId=..."
}
```

Do not put this credential in a repository or workspace config. A present invalid environment value or higher-priority `mimo.json` blocks lower-priority files instead of falling back.

The value may start with `Cookie:` and must fit on one line. Include `userId` and `mimo-mi-st_serviceToken`. OpenCode Quota also keeps `mimo-mi-st_ph` and `mimo-mi-st_slh` when present. The same three names with the legacy `api-platform_` prefix are accepted. All other cookies are discarded.

To copy the value manually:

1. Sign in at [MiMo Platform](https://mimo.mi.com/platform/).
2. Open the browser Developer Tools, then **Network**.
3. Refresh the dashboard and select the `/platform/api/v1/balance` request.
4. Copy its **Request Headers → Cookie** value into the environment variable or trusted file above.

The confirmed OpenCode provider IDs are `xiaomi`, `xiaomi-token-plan-cn`, `xiaomi-token-plan-ams`, and `xiaomi-token-plan-sgp`. In manual provider mode, put canonical `xiaomi` in `enabledProviders`.

Plan name/code only enrich the display. An explicitly expired plan does not appear active, and `currentPeriodEnd` is not treated as a quota reset. The three fixed dashboard requests are independent, so available quota or balance data still appears when another request fails.

Per-API-key costs remain unsupported until Xiaomi exposes endpoint and schema evidence for that accounting.

<a id="ollama-cloud"></a>

### Ollama Cloud

Ollama Cloud calls `https://ollama.com/api/balance`. Credit plans show a **Monthly** row (included credits left, with the period's reset time); legacy plans show **Session** and **Weekly** rows with their reset times. **Purchased** shows unexpired purchased credits in USD when there are some, or when Ollama returns nothing else. The API gives no per-model rows. Create an Ollama API key, then set:

```bash
export OLLAMA_API_KEY="your-api-key"
```

Credentials resolve in this order:

1. `OLLAMA_API_KEY`
2. Trusted user/global OpenCode config: `provider.ollama-cloud.options.apiKey`
3. A strict `ollama-cloud` API-key entry in OpenCode `auth.json`: `{ "type": "api", "key": "..." }`

Project-local `opencode.json` and `opencode.jsonc` files are not read for this secret. The old `OLLAMA_USAGE_COOKIE`, `ollama-cloud.json`, and `ollama-usage/config.yaml` cookie setup is no longer supported.

<a id="opencode-go"></a>

### OpenCode Go

OpenCode Go reads subscription quota from the official `https://opencode.ai/zen/go/v1/usage` API. OpenCode Quota automatically resolves the API key in this order:

1. `OPENCODE_API_KEY`
2. Trusted user/global OpenCode config: `provider.opencode-go.options.apiKey`
3. Trusted user/global fallback: `provider.opencode.options.apiKey`
4. A strict `opencode-go` API-key entry in OpenCode `auth.json`: `{ "type": "api", "key": "..." }`. This is the key the OpenCode CLI writes via `opencode auth login -p opencode-go`.
5. A strict legacy `opencode` API-key entry in `auth.json` as the final fallback.

Project-local `opencode.json` and `opencode.jsonc` files are not read for this secret. Use `opencodeGoWindows` to choose which validated API results appear across surfaces and in the expanded sidebar: **Five-hour**, **Weekly**, and/or **Monthly**. To keep those rows expanded but prefer one while the sidebar is collapsed, set `tuiSidebarPanel.opencodeGoPreferredWindow` to `rolling`, `weekly`, or `monthly`; an unset or unavailable preference keeps the lowest-remaining selection. These settings do not change authentication or the API request.

A window whose usage API status is `rate-limited` is exhausted: 100% used / 0% remaining, with the reported reset time kept. A stale percentage on that window is ignored. Other healthy windows in the same response stay visible. `opencodeGoWindows` still chooses which of those validated windows appear on command, toast, sidebar, compact, and prompt-bar surfaces.

The updater reports obsolete `OPENCODE_GO_WORKSPACE_ID`, `OPENCODE_GO_AUTH_COOKIE`, and global `opencode-quota/opencode-go.json` sources without reading their values or contents. Workspace/cookie material cannot be converted into the official API key. Configure and verify a supported key before removing those sources manually; see [Updating safely](updating.md#opencode-go-findings).

<a id="opencode-zen"></a>

### OpenCode Zen

OpenCode Zen reads billing and usage from unofficial OpenCode Console routes (`/api/billing/status`, `/api/billing/account`, `/api/billing/auto-recharge`, `/api/policies/members/{account id}`, and `/api/usage/cost-by-day`), so OpenCode may change them. It uses the Console session that OpenCode stores after `opencode console login`; no cookie or workspace ID is needed.

1. In a terminal, run `opencode console login` and sign in.
2. If you belong to several organizations, run `opencode console switch` and pick the one to track.
3. Check it with `/quota_status` in OpenCode, or `opencode-quota status` in a terminal.

OpenCode Quota only reads that session from OpenCode's local database; it never refreshes or writes tokens. When the session expires, Zen asks you to run `opencode console login` again; with no active organization, it asks for `opencode console switch`. Without a Console sign-in, auto mode skips Zen.

> The old `opencode-quota/opencode.json` file (`workspaceId` + `consoleSessionCookie`) and the `OPENCODE_WORKSPACE_ID` / `OPENCODE_AUTH_COOKIE` variables are no longer read. Remove them after Zen works; see [Updating safely](updating.md#opencode-zen-findings).

The monthly budget prefers a member budget from `/api/policies/members/{account id}`, where the account id is the Console user saved by `opencode console login`. Zen only trusts that response when its `userID` matches that account id. A budget rule counts only when its `policyID` and `ruleID` match a policy rule with `kind: "budget"`, `period: "month"`, and the same `scope`/`per`. Among the applicable rules, Zen shows the one with the least remaining USD, so a personal (`each`) cap wins over a shared (`combined`) cap whenever it leaves less; a member with no personal budget gets the workspace budget this way. A $0 member budget is a real blocking budget. A rule whose `selector` restricts models (`models`, `vendors`, or `inputPriceAtLeast`) and a non-zero `per: "model"` budget cannot be evaluated here. A member budget resets at 00:00 UTC on the 1st of the next month. If any budget rule cannot be evaluated (model-restricted, non-zero `per: "model"`, unmatched rule, missing amounts), Zen uses no member budget at all, adds no error, and `/quota_status` shows `member_budget_note`. Without a usable member budget, Zen falls back to the Console credit limit (`/api/billing/account`) plus the current month's usage costs (`/api/usage/cost-by-day`); a failed member route is listed as an error but never removes the balance row.

Set `opencodeMonthlyLimit` in `opencode-quota/quota-toast.json` to override the monthly budget from either source. With valid monthly usage and a positive Console/configured limit (or a $0 member budget), Zen shows a primary **Monthly budget** percentage with used, limit, and locally derived remaining USD facts. The current account balance is separate and supplementary; without a valid budget percentage, that balance becomes a primary row, next to a primary **Monthly spend** row when this month's usage is known. **Auto-reload** is a supplementary enabled/disabled row. Its raw amount and trigger remain diagnostics. The balance is required; if the credit-limit, auto-reload, or usage route fails, Zen still shows the balance, omits only the rows that need the failed data, and lists each failed route as an error.

Use root `accountingDetail: "detailed"` to admit the supplementary balance and auto-reload rows. At runtime, the removed `opencodeZenDisplay` key remains diagnostic-only. The explicit `update` command can migrate recognized file-backed `default` and `detailed` values; unsupported cases remain unchanged for manual review. See [Updating safely](updating.md#what-can-change-automatically).
