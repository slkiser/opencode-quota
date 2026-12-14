# Changelog

## [Unreleased]

## [0.10.0] - 2026-12-13

### Added

- Tell the model when a Cursor-managed background shell finishes. Completions are delivered as `<background-result>` host notes (held Run or idle synthetic/`promptAsync`), once per shell, with AwaitShell and terminal-record reads suppressing a second report, Stop dropping the queue, and pending watches surviving restart ([#150](https://github.com/oakimov/cursor-opencode-provider/issues/150)).
- Enable image input for GPT-6.3 Astra and Muse Ember 1.1 after live Cursor probes.
- Muse Ember 1.1 pricing and context metadata from Cursor's model docs (promotional free rates).
- GPT-6.3 Astra pricing and context metadata from Cursor's model docs, including Fast and long-context rates.
- OpenCode 2.x shows Cursor plan usage: CodexBar-style lane cards (% left, reset countdown, pace, daily share), CodexBar's cost grid for the last 7 days (Cursor-metered, today, token cost, tokens, requests), extra usage and plan in a collapsible TUI sidebar section, and the Cursor and third-party lanes in the prompt footer of Cursor sessions. `/cursor-usage` turns it off and on (on by default). The desktop app shows the same lanes as a composer pill on Cursor sessions, with the cards and cost grid in its popover; its Plugins switch turns it off. One shared, account-keyed cache serves every session and OpenCode process, and the server exposes it as the `cursor.usage` RPC (`./tui`, `./gui-experimental`, `./rpc` exports) ([#267](https://github.com/oakimov/cursor-opencode-provider/pull/267)).

### Changed

- Recognize OpenCode 2.x `<background-result kind="…" state="completed|cancelled|error">` notices (all kinds) as host notes; the legacy `<shell …>` wrapper is no longer matched. Compaction no longer re-sends completion notices a checkpoint already held, preferring instruction notes under the 64K host-note cap ([#150](https://github.com/oakimov/cursor-opencode-provider/issues/150)).
- Pricing refresh accepts docs rows that publish `free` token rates and reads billing notes from the current per-model pricing cards.
- A Run on a connection that received data in the last 10 seconds, or that goes through `HTTPS_PROXY`, starts without waiting for a health-check ping, as in Cursor CLI. If that connection turns out dead before Cursor answers, the Run is sent once more on a new connection; it is never sent again after Cursor answered or may have taken it. Compaction Runs still ping first and are never resent. Adapted from [@nkoynov](https://github.com/nkoynov)'s fork.
- OpenCode 2.x soft-background and background-spawn use the host `shell` tool (`timeout` / `background: true`) instead of the provider supervisor. AwaitShell reads a synthetic terminal view over the native output file, whose path comes only from the host's structured result; past 8 MiB the view keeps the newest output and says what it leaves out; host completion notices are filtered for one report / AwaitShell final / Stop. A deadline after a soft handoff stays with the host-owned command through restart. OpenCode 1.x keeps the classic supervisor fallback (no background jobs). Cancel-on-timeout still uses the host’s authorized shell adapter ([discussion #132](https://github.com/oakimov/cursor-opencode-provider/discussions/132)).
- `scripts/isolated-check.sh` runs the live shell scenario without `--live-shell` when a trusted pull request changes background shell code, and says so when trust is missing ([#248](https://github.com/oakimov/cursor-opencode-provider/pull/248)).
- `--live-narration` also runs `scripts/live-question.py`: the model explains a choice and asks through each host's native question flow. The eval checks that the explanation shows once as text before the question and reports whether it came from a marked block, the unmarked fallback or ordinary text. Follow-up to [#265](https://github.com/oakimov/cursor-opencode-provider/pull/265).
- A renewed Cursor session reuses the agent host resolved for its account, instead of asking GetServerConfig again; the in-process memo is no longer keyed by a hash of the access token.

### Fixed

- Cursor progress notes now appear in order as visible text across models, including explanations before questions. Explicit narration markers take priority over the two-block fallback ([#265](https://github.com/oakimov/cursor-opencode-provider/pull/265), [@nkoynov](https://github.com/nkoynov)).
- OpenCode 2.x compaction resolves the current Cursor model and variant on every attempt. Failures identify the stage that stopped compaction in the session error.
- OpenCode 2.x can compact a Cursor session before the plugin has cached the selected model, including after a plugin reload. This fixes the local `Cursor compaction capacity_limit` error.
- OpenCode 2.x compaction no longer fails with "another provider instance owns the session's Run" after a plugin reload during a tool step. The reloaded provider takes the session's Run over from the one it replaced and imports host history with the step's tool results. It still refuses while that Run is mid-step.
- A model choice Cursor cannot run as asked ends the turn with a request to pick a variant, instead of running another variant that may cost more: an OpenCode 1.x saved variant the model no longer lists, a `reasoningEffort` the model does not offer, and a stale pick. OpenCode 2 no longer retries a stale pick.
- A variant picked from a model list that predates a parameter Cursor added to the model, such as Gemini 4 Neon's context tier, runs with the picked values instead of failing every turn as stale, when the new parameter cannot raise spend: a context tier outside max mode, or `fast: false`. A pick that names its context tier keeps it. Any other new parameter, or a value Cursor changed or removed, still fails until a variant is picked again ([#247](https://github.com/oakimov/cursor-opencode-provider/issues/247), [@nkoynov](https://github.com/nkoynov)).
- Cursor's provider errors and High Load end the turn as a 400, not a 429, so OpenCode 2 no longer reports them as a rate or usage limit. Usage, rate and plan limits keep 429. Cursor's free-tier upgrade requirement now ends the turn without a retry, as in Cursor CLI ([#246](https://github.com/oakimov/cursor-opencode-provider/issues/246), [@nkoynov](https://github.com/nkoynov)).
- An AskQuestion option whose label contains a comma, such as "Yes, lower it (Recommended)", reaches Cursor as the option the user picked, not as text they typed. A single-select answer that starts with a label, such as "Redis, but with a TTL", stays the user's own text ([#244](https://github.com/oakimov/cursor-opencode-provider/issues/244), [@nkoynov](https://github.com/nkoynov)).
- A turn that stalled once, kept working for minutes and then stalled again no longer ends with "Cursor Run sent no frames". A step the host receives ends the 180 s stall retry window; only stalls with no step between them share it ([#245](https://github.com/oakimov/cursor-opencode-provider/issues/245), [@nkoynov](https://github.com/nkoynov)).
- Parse OpenCode 2.x background-shell and `<background-result>` notices in linear time so malformed shell output or message text cannot stall the provider ([#248](https://github.com/oakimov/cursor-opencode-provider/pull/248)).
- After an in-place `summarize_action`, chronological host instruction and agent updates are sent again on the next turn when they still differ from the frozen baseline. The summary replaces the checkpoint that held those updates; the context epoch now reopens its admitted source snapshot the same way host notes are deferred.
- OpenCode 2: Cursor cancel-on-timeout shells stop at Cursor's deadline and report `timeout` instead of keeping the process running after the host moves it to the background with exit 0. A user-moved background shell is reported as backgrounded, not as a successful exit. OpenCode 1.x still kills cancel-on-timeout natively.
- OpenCode 1.x and 2.x retry a compaction history import under one Run retry budget for setup and streaming failures, including after discarded output. Stop cancels a pending retry, and discarded finishes leave usage available for the next visible turn ([#223](https://github.com/oakimov/cursor-opencode-provider/issues/223), [@nkoynov](https://github.com/nkoynov)).
- A compaction history import that cannot send a tool refusal keeps the prior conversation checkpoint.
- OpenCode 2: a compaction after a steer Cursor never answered imports the host history first, so the next turn continues on Cursor's summary instead of starting a new conversation without it ([#219](https://github.com/oakimov/cursor-opencode-provider/issues/219), [#220](https://github.com/oakimov/cursor-opencode-provider/pull/220), [@nkoynov](https://github.com/nkoynov)).
- OpenCode 2: compaction preserves pending steers through history imports and forwards the host's summary when Cursor returns it without updating its checkpoint ([#220](https://github.com/oakimov/cursor-opencode-provider/pull/220)).
- OpenCode 2: save unanswered steer receipts when a Run fails so a restart can still use them to recover from host history ([#220](https://github.com/oakimov/cursor-opencode-provider/pull/220)).
- Retry a Run that Cursor drops after it summarized an oversized history inside the turn and before it saved a checkpoint. A rebuilt turn or a compaction's history import failed instead with "automatic retry unsafe" ([#226](https://github.com/oakimov/cursor-opencode-provider/issues/226), [@nkoynov](https://github.com/nkoynov)).
- A request the model's provider refuses for its content is reported as refused, not as a failed login. The error told users to sign in again, and OpenCode 2 now records it as a content-filter failure ([#231](https://github.com/oakimov/cursor-opencode-provider/issues/231), [@nkoynov](https://github.com/nkoynov)).
- OpenCode 2: a compaction imports a request Cursor never checkpointed once. It was appended a second time, as the latest request, when tool media, a host note or another message followed it. When a compaction trims older history to fit the model, it now fails if it would drop that request, even if a tool result quotes it, and no longer fails when the request is kept ([#230](https://github.com/oakimov/cursor-opencode-provider/issues/230), [@nkoynov](https://github.com/nkoynov)).
- OpenCode 2: compaction no longer fails with "would discard a promoted steer" while the host history still holds that steer after a failed tool, or after another provider's compaction already absorbed it ([#232](https://github.com/oakimov/cursor-opencode-provider/issues/232), [@nkoynov](https://github.com/nkoynov)).
- Keep tool results Cursor received in a turn that was cut before its next checkpoint. After a final error, a shutdown or a failed or stopped compaction, the next turn rebuilds from the host history and a compaction imports it; both continued on a checkpoint without the results ([#227](https://github.com/oakimov/cursor-opencode-provider/issues/227), [@nkoynov](https://github.com/nkoynov)).
- A failed or stopped compaction import no longer makes the next turn repeat host notes that the conversation's checkpoint already holds ([#228](https://github.com/oakimov/cursor-opencode-provider/issues/228), [@nkoynov](https://github.com/nkoynov)).
- After a compaction imports a history whose latest answer is only tool calls and the summary then fails, the next turn or compaction continues on the import instead of sending the whole history again ([#229](https://github.com/oakimov/cursor-opencode-provider/issues/229), [@nkoynov](https://github.com/nkoynov)).
- A history rebuild or compaction import on a model with a measured context limit counts the system prompt once. It was counted twice, so a rebuild that fits failed with "prompt is too long" and an import left out messages it had room for ([#235](https://github.com/oakimov/cursor-opencode-provider/issues/235), [@nkoynov](https://github.com/nkoynov)).
- OpenCode 2: after a compaction whose next turn fails before Cursor saves it, the following turn still leaves out the host's copy of the summary. The provider's own "continue" text is added only to a turn that held nothing but that copy, and is no longer carried over or imported as a user request ([#236](https://github.com/oakimov/cursor-opencode-provider/issues/236), [@nkoynov](https://github.com/nkoynov)).
- A compaction renews a credential Cursor rejects once, like an ordinary turn. The summary also no longer uses the token from before a long history import ([#237](https://github.com/oakimov/cursor-opencode-provider/issues/237), [@nkoynov](https://github.com/nkoynov)).
- A compaction sends its history import again when the connection drops while the import is still uploading. When Cursor refuses a request before reading all of it, the error now gives Cursor's reason instead of a failed write, and a rejected login is renewed once, on an ordinary turn too ([#239](https://github.com/oakimov/cursor-opencode-provider/issues/239), [@nkoynov](https://github.com/nkoynov)).
- A compaction keeps the session's agent, edit rule and approved plan. After a history import, leaving plan mode works again; a plan approved just before a compaction switches the session to the build agent; and an edit rule that denies edits still blocks such an approval. A compaction also no longer fails when the turn it has to end does not finish in time ([#240](https://github.com/oakimov/cursor-opencode-provider/issues/240), [#241](https://github.com/oakimov/cursor-opencode-provider/issues/241), [@nkoynov](https://github.com/nkoynov)).
- A compaction keeps host notes, such as instructions from a nested `AGENTS.md`. Once a summary or a history import replaces the checkpoint that held them, the next turn sends them once more, after a restart too. This covers notes from finished turns and from a turn the compaction ended, up to the newest 64K characters. A failed summary repeats nothing ([#238](https://github.com/oakimov/cursor-opencode-provider/issues/238), [@nkoynov](https://github.com/nkoynov)).
- Keep unanswered steers and waiting host notes when a turn that rebuilds from the host history fails before its Run opens and OpenCode restarts. A later compaction could then drop such a steer instead of refusing ([#242](https://github.com/oakimov/cursor-opencode-provider/issues/242), [@nkoynov](https://github.com/nkoynov)).
- OpenCode 1.x on macOS: when a background shell's supervisor is killed, its idle helper ends within seconds. It could stay for up to 30 seconds ([#248](https://github.com/oakimov/cursor-opencode-provider/pull/248)).
- OpenCode 2: a background shell's completion notice no longer makes the model reply a second time when AwaitShell already returned the final state ([#248](https://github.com/oakimov/cursor-opencode-provider/pull/248), [@nkoynov](https://github.com/nkoynov)).
- When the agent kills its own background shell, the completion notice waits for your next message instead of starting a turn, and stays quiet across an OpenCode restart before that message. A completion saved by a settled tool replay also waits quietly ([#248](https://github.com/oakimov/cursor-opencode-provider/pull/248), [#251](https://github.com/oakimov/cursor-opencode-provider/issues/251), [@nkoynov](https://github.com/nkoynov)).
- OpenCode 2: a turn that starts a new Cursor conversation keeps the saved background shell watches even when the session has no other state to keep, so a restart after that turn fails before its Run still knows the shell ([#252](https://github.com/oakimov/cursor-opencode-provider/issues/252), [@nkoynov](https://github.com/nkoynov)).
- OpenCode 2: a trailing shell notice remains eligible for the next turn if the tool-result upload is aborted without a host Stop, or if the result write and rebuild both fail. If the rebuild carries the notice, later copies are suppressed ([#253](https://github.com/oakimov/cursor-opencode-provider/issues/253), [@nkoynov](https://github.com/nkoynov)).
- OpenCode 2: a mid-turn compaction that ends a held Run sends the notes that trail the step's tool results with them, so a background shell notice that arrived during the step reaches Cursor after the summary instead of being lost. This also holds when Cursor no longer waits for any results, or OpenCode compacts an idle session before sending its shell wake ([#254](https://github.com/oakimov/cursor-opencode-provider/issues/254), [@nkoynov](https://github.com/nkoynov)).
- OpenCode 2: the output of a background shell with a hard deadline no longer ends with a private `__CURSOR_SHELL_…` marker. A deadline shows as `Timed out after <N>ms.` ([#248](https://github.com/oakimov/cursor-opencode-provider/pull/248), [@nkoynov](https://github.com/nkoynov)).
- OpenCode 2: the record of a background shell that died with the OpenCode server ends as `aborted` after a restart, with when it was last seen running and when it was found gone. It stayed `running` ([#248](https://github.com/oakimov/cursor-opencode-provider/pull/248), [@nkoynov](https://github.com/nkoynov)).
- OpenCode 2: the host's `Exit code: N` line no longer reaches Cursor as command output. The provider now matches the current release's wording ([#248](https://github.com/oakimov/cursor-opencode-provider/pull/248)).
- The review and isolated-check scripts and their tests find system tools on NixOS ([#248](https://github.com/oakimov/cursor-opencode-provider/pull/248), [@nkoynov](https://github.com/nkoynov)).
- Isolated PR checks on macOS can finish their unit tests ([#234](https://github.com/oakimov/cursor-opencode-provider/pull/234)).
- `scripts/isolated-check.sh` reaches its trusted live runs again. `--live`, `--live-compaction` and `--live-shell` stopped with "not a git repository" when they fetched the pull request head a second time ([#249](https://github.com/oakimov/cursor-opencode-provider/issues/249)).
- `scripts/configure-opencode.sh` writes an OpenCode 1.x profile that loads the plugin without an npm install. A slow or unreachable npm registry made `bun run live-test` time out on 1.x before the plugin loaded ([#248](https://github.com/oakimov/cursor-opencode-provider/pull/248)).
- Update `protobufjs` to 7.6.6 for [GHSA-vr58-973w-rrxh](https://github.com/advisories/GHSA-vr58-973w-rrxh) and [GHSA-85hq-9rm8-3w8q](https://github.com/advisories/GHSA-85hq-9rm8-3w8q).

### Removed

- Drop the recorded image-input results for Claude 4.5 Sonnet (`claude-sonnet-4-5`), Gemini 3.6 Flash, Gemini 3.7 Flash and GPT-5 Mini, which Cursor no longer lists. If one of them is still selected, it runs as text-only.

## [0.9.1] - 2026-12-05

### Added

- Enable image input for GPT-6 Astra, Luna, and Sol, GPT-6.1 Sol and Terra, and GPT-6.2 Astra and Sol after live Cursor probes.

### Changed

- Pricing and context windows are read from the current Grok Build docs. GPT-5 family prices the docs no longer list stay at the last rates Cursor published, including Fast and long-context tiers, and a refresh keeps them. Context windows the docs no longer list are kept the same way. A price or window the docs publish replaces that retained value ([#217](https://github.com/oakimov/cursor-opencode-provider/pull/217)).
- Added published Standard, Fast, and long-context pricing for seven GPT-6 models. Gemini 4 Argon and Carbon now use the published rates after their introductory pricing ended.
- Pricing reviews compare the committed snapshot with the live public docs without provider credentials.

### Fixed

- Compaction on OpenCode 1.x and 2.x imports the host history when a turn ends before Cursor checkpoints its delivered tool results. The provider remembers that the checkpoint is incomplete after a Stop or restart ([#218](https://github.com/oakimov/cursor-opencode-provider/pull/218)).
- On OpenCode 2.x, a compaction started right after a Stop, while the Stop was still cancelling a turn that waited on a tool, no longer summarizes a checkpoint taken before that tool ran. It now imports the host history, tool results included, as it already did when the Stop had finished first ([#216](https://github.com/oakimov/cursor-opencode-provider/issues/216), [@nkoynov](https://github.com/nkoynov)).
- Accept fine-grained Cursor API keys (`grok_…`) for exchange and renewal in OpenCode 1.x and 2.x, including model discovery after sign-in ([#212](https://github.com/oakimov/cursor-opencode-provider/issues/212), [#213](https://github.com/oakimov/cursor-opencode-provider/pull/213), [@asomers](https://github.com/asomers)).
- A finished plan step reports its outcome even when Cursor returns no final text. When the host repeats a finished tool result, the provider acknowledges it locally, preserves the conversation checkpoint, and carries any new host notes into the next turn ([#209](https://github.com/oakimov/cursor-opencode-provider/issues/209), [#211](https://github.com/oakimov/cursor-opencode-provider/pull/211)).
- A compaction no longer replaces the conversation with an unusable summary from Cursor. Cursor once answered a summary with `[toxicity=0]<bos>`; the provider accepted it and the agent lost its context mid-turn. A summary Cursor reports as failed, or that is empty, model marker tokens or under 100 characters without them, in its text or in the checkpoint the conversation resumes from, is now asked for once more; a second one fails the compaction and the conversation keeps its checkpoint ([#208](https://github.com/oakimov/cursor-opencode-provider/issues/208), [#210](https://github.com/oakimov/cursor-opencode-provider/pull/210), [@nkoynov](https://github.com/nkoynov)).
- Compaction imports rewritten history or a request missing from Cursor's checkpoint, even if its Run finished. Failed imports keep the prior checkpoint for retry. On OpenCode 1.x, completed summaries count toward the latest answer, and a Cursor failure without tool results avoids replaying an older step's results ([#214](https://github.com/oakimov/cursor-opencode-provider/issues/214), [#215](https://github.com/oakimov/cursor-opencode-provider/pull/215), [@nkoynov](https://github.com/nkoynov)).

## [0.9.0] - 2026-11-29

### Breaking Changes

- Saved OpenCode variant picks that use the old full-name keys (for example `grok-4.7#Grok 4.7 High 500k`) no longer match a variant until it is picked again under its new key. OpenCode 1.x sends the model's default variant meanwhile; OpenCode 2.x rejects the prompt with a variant-unavailable error. A variant whose delta is empty is keyed `Standard`, because OpenCode reserves `default` for "no variant".

- Fast choices that now have a dedicated price move to the corresponding `-fast` model. Reselect any saved Fast choice under the new entry.

### Added

- `scripts/isolated-check.sh --live-compaction` forces a compaction on OpenCode 1.x and 2.x after the same trust decision as `--live`, and only when the diff touches compaction. `scripts/compaction-eval.sh` checks that the summary and the following answers still carry the planted facts. Isolated checks also run a compaction contract against the archived subject.
- `scripts/lib/model-stats.py` records each OpenCode model call from 1.x and 2.x JSON. `live-test.sh`, `live-compaction.sh`, and `compaction-eval.sh` print `MODEL_STATS` per-call records, subtotals by script, scenario, run, role, and other caller labels, and a final total. `total` is the sum of input, output, reasoning, cache read, and cache write for every record and every subtotal. A provider-reported total is kept separately when OpenCode sends one. A call with no usage is reported missing, and a category OpenCode omits is not counted as zero. Compaction can recover usage from its own new session row when stdout has no usage.
- Gemini 4 Carbon, Hydrogen, and Neon token prices and context windows from Cursor's model docs (`gemini-4-carbon`, `gemini-4-hydrogen`, `gemini-4-neon`).
- Enable image input for Gemini 4 Carbon, Hydrogen, Neon, and Kimi K3 after live Cursor probes ([#204](https://github.com/oakimov/cursor-opencode-provider/pull/204), @thaoran).
- `CURSOR_PROGRESS_CONTINUATION=0` (or `false`, `off`, `no`) turns off the follow-up Run opened when a tool-enabled turn ends with a short progress fragment. The turn then ends with that fragment. The follow-up stays on by default ([#186](https://github.com/oakimov/cursor-opencode-provider/issues/186), @adonm).
- `CURSOR_PROVIDER_CACHE_TTL_MS` sets how long a persisted conversation snapshot stays eligible for reuse (24 h by default). Abandoned writer temps still expire after 24 h ([#184](https://github.com/oakimov/cursor-opencode-provider/pull/184), @adonm).
- Native OpenCode 2.x session runs accept short effort aliases such as `#max` and `#high-fast` when they identify one choice. The picker keeps one entry under its original display label. ACP effort selectors use that label ([#183](https://github.com/oakimov/cursor-opencode-provider/pull/183), @adonm).
- First-time [review harness setup guide](docs/review-harness.md): supply App credentials or a PAT, run a Cloud Agent or local review, what a published COMMENT review contains, harness architecture (tests, evals, live OpenCode runs, extending scenarios).
- `review-publish.py post --token-env NAME`, `review-publish.py threads --token-env NAME`, and `complete-resolutions.py --token-env NAME` read a GitHub personal access token (`ghp_` or `github_pat_`) from that environment variable and send it on every `gh` call those commands make. Without the option, those commands use the GitHub App installation token.

### Changed

- Live checks and the compaction eval use `cursor/default` unless `OPENCODE_LIVE_MODEL` is set. The import scenario runs with `cursor/composer-2.5` (`OPENCODE_EVAL_OTHER_MODEL`) and the grader is `cursor/grok-4.7` (`OPENCODE_COMPACTION_GRADER_MODEL`). Those variables select a different setup. The grader and the import model must be a different id from the model under test. A provider prefix or a `#` or `@` variant is still that id. The compaction reserve uses the context limit of the model that runs the compact turn. A compact turn that finishes without `summarize: done` fails the harness (`summary=not_triggered`) and is not scored as an empty summary. A question or conditional about whether a planted bug is confirmed does not count as resolving it. Live checks prove the worktree plugin from that run's import and setup lines.
- The compaction eval accepts an exact reply wrapped in markdown or code ticks, and its contradiction question asks which path the session decided. The summary itself must still name `src/parser.ts` and `parseHeader`. The planted session leaves `BUG-17` unconfirmed, and the summary must still say `parser-empty-input` waits, is blocked, or is pending on that. The write-directory answer must name `src/parser/` and `E_EMPTY`. A second compaction is scored from its own summary. Grading uses a separate configuration at temperature 0 and denies all tools.
- OpenCode compaction on a Cursor model is Cursor's own summary: Cursor summarizes the session's conversation in place with `summarize_action`, as Cursor CLI's `/summarize` does, and the next turn continues on the same conversation. OpenCode's transcript is no longer sent as a prompt and the conversation is no longer reminted. OpenCode 2.x takes the summary from the `compaction` hook, with the session's model variant, and declines background summaries. A compaction during a turn first ends that turn with the tool results OpenCode has, then summarizes once. After a history import, the next turn takes the session agent's system rule instead of resending it as an update. Summaries follow Cursor's section layout instead of OpenCode's template ([#203](https://github.com/oakimov/cursor-opencode-provider/issues/203), @nkoynov).
- Rebuilt history (another model answered, an unusable checkpoint, an interrupted Run, a compaction import) goes to Cursor as up to five earlier user turns instead of inside the request, so Cursor summarizes what does not fit and keeps the request ([#203](https://github.com/oakimov/cursor-opencode-provider/issues/203)).
- The 80 % context check on rebuilt history now applies only to models with a measured silent cutoff (`gpt-5.4-mini`, 56k input tokens); other models send the whole history, as Cursor CLI does. See [effective context](docs/effective-context.md).
- New review ledgers assess candidates at the exact PR head, diagnose failed checks beyond baseline provenance, and report fixes on other commits separately. Missing diagnoses or contradictory assessments stop rendering; unknown causes keep the review incomplete and already-retained previews remain recoverable. See the [review procedure](docs/pr-review.md#reviewed-head-and-fixes-elsewhere).
- Isolated PR checks run harness-owned model and retention contracts against the archived subject and its merge base, including accepted metadata variations, upstream tuple preservation, cache identity at the Run boundary, expiry boundaries and inherited settings. Independent checks and unit tests still run after a contract failure. A contract failure whose diagnostics already fail on the merge base is reported as pre-existing and does not block the live credential; a new contract failure, or an install, build, typecheck, or unit-test failure, still does.
- Re-reviews update the reviewer's existing summary post after a new approved preview, keeping its URL and earlier inline threads. `review-publish.py reviews` inventories target snapshots; changed or unconfirmed updates never fall back to a duplicate post ([#187](https://github.com/oakimov/cursor-opencode-provider/pull/187)).
- OpenCode variant picker keys are now the delta after the model name (`Extra High`, `No Thinking Low`, `High 500k`) instead of repeating the full Cursor display string; Fast and dedicated context-tier entries (`-500k`, `-1m`) also drop their redundant `Fast` / tier token, and variants are ordered No Thinking → Thinking then Low → Max.

### Fixed

- Hard-timeout soft-window settle waits up to 8 s (was 4 s) so a TERM-ignoring command can finish its three-second grace and drain before the launcher gives up on the finished record under load.
- After an abrupt supervisor death, the updater stops the collector immediately instead of waiting up to five seconds for pipe EOF that a detached descendant may never deliver.
- Compaction harness `context-window.py` still finds bun when PATH dropped a directory that also holds `opencode` (for example MacPorts `/opt/local/bin`).
- The compaction reserve uses the OpenCode catalog limit for the model that runs the compact turn, including a generated long-context id.
- Isolated `--live-compaction` mounts this checkout's source and installed packages beside its scripts so the context helper can load the catalog.
- A Cursor compaction summary that ends in a Connect error, or whose Run sends no frames, fails that compaction once. OpenCode does not retry it and does not treat it as a context overflow.
- A long session's compaction no longer fails with "Compaction summary did not match the required template": an oversized compaction request no longer reaches Cursor as one user message that Cursor cut, request and all ([#203](https://github.com/oakimov/cursor-opencode-provider/issues/203), @nkoynov).
- A plugin loaded from a local OpenCode 2.x build publishes that build's `dist/index.js` as its AI SDK package. When the plugin's SDK hook does not supply a model, OpenCode now imports the local build instead of installing the published package. `CURSOR_OPENCODE2_DEV_ENTRY` still takes priority, `CURSOR_OPENCODE2_USE_LOCAL_DIST=0` keeps the published package, and registry installs are unchanged ([#185](https://github.com/oakimov/cursor-opencode-provider/issues/185), @adonm).
- OpenCode 2.x refreshes an expired Cursor model catalog on host activity without reloading the Location. Failed refreshes keep the last good catalog ([#194](https://github.com/oakimov/cursor-opencode-provider/issues/194), @adonm).
- Use published Fast and long-context rates for selectable Cursor models. The pricing table takes precedence, followed by the Cursor model page and the provider's API list rate for supported gaps. OpenCode 2.x displays the context tiers. OpenCode 1.19.6 shows the flat model rate and uses the applicable tier when recording a step's cost. Auto stays unpriced because billing can vary by route and plan. ([#199](https://github.com/oakimov/cursor-opencode-provider/pull/199))
- Apply Gemini 3.1 Pro's published Standard tier above 200k prompt tokens, even though Cursor serves it as one model entry.
- Offline pricing generation uses saved markdown and model pages, plus provider inputs where needed. The same saved inputs reproduce the generated file regardless of local paths. Generation rejects missing Fast and long-context rates before writing.
- Published review summaries no longer include the local publication plan. A retained preview that still contains that plan posts with the plan removed and its approved bytes unchanged. Planned replies and thread resolutions stay in the `review-publish.py show` report and are not part of the posted review ([#196](https://github.com/oakimov/cursor-opencode-provider/pull/196)).
- Isolated reviews now exercise short effort alias selection, quarantined snapshot recovery and corrupt model-cache replacement. Incomplete contract output and newly failing fixtures block the live check ([#188](https://github.com/oakimov/cursor-opencode-provider/pull/188)).
- Re-review findings at current-diff locations create native inline code threads while the existing summary is updated in place. The summary does not repeat a finding that is posted inline; findings outside the diff stay in the summary. New comments from one re-review share one review with an empty body, and `post` refuses a second review whose body contains summary text when this publishing identity already has a stamped summary. The App identifies itself by the `<slug>[bot]` login from `GET /app`, because an installation token cannot call `GET /user`; a personal access token still uses `GET /user`. Another author's summary does not block the first post. The catalog contract compares each choice with its wire model id, so a tuple moved onto another model fails. Existing comment snapshots prevent duplicate edits, and partial inline publication keeps its own recovery receipts. `post` refuses the update, before any write, when a finding's path, line and side sit in the pull diff but the rendered comments omit them ([#188](https://github.com/oakimov/cursor-opencode-provider/pull/188)).
- Preserve selectable model and variant ids that collide with object keys in both OpenCode catalogs. Keep their original Cursor ids and parameters, and leave inherited pricing keys unpriced ([#188](https://github.com/oakimov/cursor-opencode-provider/pull/188)).
- Read model selection metadata from the current cache file and generation, even when two files have the same timestamp ([#188](https://github.com/oakimov/cursor-opencode-provider/pull/188)).
- Use Cursor’s published token costs and 1M context fallbacks for `glm-5p3` and `glm-5p3-flash` in OpenCode 1.x and 2.x ([#193](https://github.com/oakimov/cursor-opencode-provider/issues/193), [@adonm](https://github.com/adonm)).
- Preserve documented long-context rates when Cursor adds columns before Notes in its pricing tables ([#195](https://github.com/oakimov/cursor-opencode-provider/pull/195)).
- Thread listing, the pre-publish thread lookup, and resolution reads no longer call `gh` anonymously. `post`, `threads`, and `complete-resolutions.py` send one credential on every `gh` call: the `--token-env` personal access token when that option is set, otherwise the GitHub App installation token. The named token wins over an ambient `GH_TOKEN` or `GITHUB_TOKEN`.
- Cancelling `scripts/isolated-check.sh` or `scripts/isolate-run.sh` with TERM, INT, HUP or QUIT sent only to the script's own process now stops the sandboxed command before the archive or staging files are removed, including the `--live` run that holds `CURSOR_API_KEY`; the command used to keep running. A boundary still running `ISOLATE_TERM_GRACE` seconds later (default 10) is killed, and the script exits 128 plus the signal number. `scripts/live-test.sh` also stops OpenCode on QUIT. SIGKILL still cannot be forwarded.
- Background shells supervised by Bash 4.2 or later refresh their terminal header every second using builtins. An idle supervisor starts one wait helper every 30 seconds, and that helper exits when the supervisor dies. The header refresh also detects an unexpectedly dead group leader and prompts cleanup of its surviving payload. Older shells keep their one-second polling ([#192](https://github.com/oakimov/cursor-opencode-provider/pull/192), [@nkoynov](https://github.com/nkoynov)).
- A Run that drops right after completed tool results is rebuilt from host history again when Cursor earlier asked to move a running shell or subagent to the background. The provider refuses that request with a bare status: it ran nothing, told the model nothing and needs no result in history ([#182](https://github.com/oakimov/cursor-opencode-provider/issues/182), [@nkoynov](https://github.com/nkoynov)).
- That rebuild is also no longer refused (`opaque-activity`) after an AwaitShell Cursor ran itself that slept its whole length, or that timed out with the shell still running. A finished task's exit code, an error, a regex match or an early wake still keeps the failure final ([#189](https://github.com/oakimov/cursor-opencode-provider/issues/189), [@nkoynov](https://github.com/nkoynov)).
- Background shells detach again when OpenCode 2.2.7 or later runs zsh. The shell adapter accepted only `-c <command>`, so `zsh +o nomatch -c <command>` ran the command in the foreground until it ended or OpenCode's tool timeout killed it. The background command now also runs with the options OpenCode gives the shell, as a foreground one does ([#190](https://github.com/oakimov/cursor-opencode-provider/issues/190), [@nkoynov](https://github.com/nkoynov)).
- Background shells no longer die partway under OpenCode 2.3.0, whose process daemon kills an exited shell command's process group 25 commands later. The supervisor, and an unmanaged background spawn, now run in a process group of their own, on macOS too. Stop and OpenCode's tool timeout still stop a command during its foreground window, and a killed launcher now leaves an aborted record ([#191](https://github.com/oakimov/cursor-opencode-provider/issues/191), [@nkoynov](https://github.com/nkoynov)).
- A background shell's group and output collector now exit if the supervisor dies while starting them. Reading the stale terminal then reports it as aborted with an unknown exit status ([#197](https://github.com/oakimov/cursor-opencode-provider/pull/197), [@nkoynov](https://github.com/nkoynov)).

## [0.8.7] - 2026-11-09

### Added

- Claude Fable 5.2 pricing, context, and capability metadata from Cursor's model docs

### Changed

- `CURSOR_PROVIDER_DEBUG=1` no longer writes a line per wire frame and KV message (`pump frame`, `frame yield`, `kv frame raw`, `kv replied` unless the blob was missing, a held Run's `answered KV` and `queued a frame`); `CURSOR_PROVIDER_DEBUG=2` (or `verbose`) still does. With `CURSOR_PROVIDER_DEBUG_LOG_MODE=rotate`, `extractTools:` lists each distinct tool list once per log file and names it by `tools=<hash>` afterwards, again at least every 10 minutes ([#160](https://github.com/oakimov/cursor-opencode-provider/issues/160), [@nkoynov](https://github.com/nkoynov)).
- Local test checks detect Linux, macOS and Windows capabilities; Windows can run the full suite through a local Linux-container engine without Cursor agent installed.
- Cloud Agent setup installs the current OpenCode 1.x (`opencode1`) and 2.x (`opencode`) at install time. The live test loads the classic plugin on 1.x and `plugin-opencode2` on 2.x, and a missing binary for either major fails the run.

### Fixed

- Unwrapping host `<system-update>` notes now takes linear time, so a note with many unclosed `<system-update>` tags can no longer stall a turn (CodeQL `js/polynomial-redos`).
- Image bursts no longer lose pending saves at the ninth image. Accepted images retain their bytes through saving; a shared 400 MiB payload budget refuses only new writes that do not fit. Refused copies of attached images also notify the model, immediately or on the next user turn if Cursor has ended the Run ([#165](https://github.com/oakimov/cursor-opencode-provider/issues/165), [#166](https://github.com/oakimov/cursor-opencode-provider/pull/166), [@nkoynov](https://github.com/nkoynov)).
- New manual review payloads require a revision-matched evidence ledger and isolated-check exit record; preview and publication recheck retained evidence while preserving existing pending previews.
- Debug and recovery logs retain recent diagnostics with OpenCode-style in-place trimming by default, or configurable numbered archives with `CURSOR_PROVIDER_DEBUG_LOG_MODE=rotate` ([#160](https://github.com/oakimov/cursor-opencode-provider/issues/160), [@nkoynov](https://github.com/nkoynov)).
- Log rotation preserves archives when the active file cannot be renamed, and stale maintenance cleanup preserves replacement owners' locks ([#163](https://github.com/oakimov/cursor-opencode-provider/pull/163), [@nkoynov](https://github.com/nkoynov)).
- A Run Cursor cuts right after a tool result now rebuilds from host history when it earlier delivered an early steer or host note that history still holds, instead of ending the turn as "automatic retry unsafe" ([#159](https://github.com/oakimov/cursor-opencode-provider/issues/159), [@nkoynov](https://github.com/nkoynov)).
- That rebuild is no longer refused (`missing-host-results`) when Cursor earlier waited on a background shell: its polls of the shell's terminal record are answered by the provider, ran nothing on the host, and no longer count as tool calls without a result ([#159](https://github.com/oakimov/cursor-opencode-provider/issues/159), [@nkoynov](https://github.com/nkoynov)).
- The same rebuild also proceeds after the provider itself answered the empty read before a new file's edit or a Task attachment read, provided history holds that call's result, or a read of a missing file ([#172](https://github.com/oakimov/cursor-opencode-provider/issues/172), [@nkoynov](https://github.com/nkoynov)).
- A failed OpenCode 1.x download no longer leaves the previous binary in place and reports a successful install.
- OpenCode 1.x model metadata now sets `reasoning` from reasoning variants too, not only `supports_thinking`, covering `deepseek-v41-flash-1017`, `claude-sonnet-5-5`, `claude-haiku-5-5` and `muse-wonder-1.0` ([#168](https://github.com/oakimov/cursor-opencode-provider/issues/168), [#169](https://github.com/oakimov/cursor-opencode-provider/pull/169), [@adonm](https://github.com/adonm)).
- Linux isolated checks can run their nested sandbox tests after dropping privileges, allowing the full suite to pass before the separate live-test trust gate ([#161](https://github.com/oakimov/cursor-opencode-provider/pull/161)).
- Review setup reports its read-only GitHub lookup accurately instead of claiming no GitHub call occurred ([#161](https://github.com/oakimov/cursor-opencode-provider/pull/161)).
- Manual reviews preserve failed command statuses and exit codes alongside evidence of baseline or environment failures; publication supports bundled GitHub CLIs without `--slurp` ([#161](https://github.com/oakimov/cursor-opencode-provider/pull/161)).
- Local test checks stop owned descendants before removing their source snapshot, including after a successful leader, SIGINT, SIGTERM, or repeated cancellation ([#161](https://github.com/oakimov/cursor-opencode-provider/pull/161)).
- Live OpenCode smoke tests remove native runtime scratch files on exit while preserving pre-existing files in the configured temp root.
- Isolated checks on macOS can write their source, home and temp directories when those live under the default temp directory, instead of every write failing while the run exits 0.

## [0.8.6] - 2026-11-05

### Added

- DeepSeek V4.1 Flash 1017 pricing, context, and capability metadata from Cursor's model docs
- Cloud Agent bootstrap, isolated PR checks, live-test harness, and GitHub App COMMENT review publication (`scripts/cloud-agent-install.sh`, `isolated-check.sh`, `review-publish.py`).
- Recovery-only diagnostics (`CURSOR_PROVIDER_RECOVERY_DEBUG=1`) record interruption, recovery decisions, and host-call/result IDs without logging prompt or tool payloads.

### Changed

- Manual review findings require a named contract, reachable trigger, causal path, and consequence before publication ([#156](https://github.com/oakimov/cursor-opencode-provider/pull/156)).
- Run messages of 1 KiB or more are gzip-compressed like Cursor CLI (~4× smaller); a gzip refusal retries once uncompressed for that process ([discussion #127](https://github.com/oakimov/cursor-opencode-provider/discussions/127)).
- Gzip runs on zlib's thread pool so large Run uploads no longer stall the event loop (follow-up to [#133](https://github.com/oakimov/cursor-opencode-provider/pull/133)).
- CreatePlan saves through an advertised host write/patch before execution review; only explicit Yes approves implementation ([#90](https://github.com/oakimov/cursor-opencode-provider/issues/90)).

### Fixed

- Publish CI enables user namespaces so isolation tests pass on ubuntu-latest.
- Soft-deny background-shell probes no longer keep a tool step open ~5 minutes while Cursor delivers a host note ([#155](https://github.com/oakimov/cursor-opencode-provider/issues/155), [@nkoynov](https://github.com/nkoynov)).
- Review harness: persistent private storage, re-review resolution, offline eval/ledger checks, `/usr/local/bin` OpenCode in the isolate, GitHub App token scoping, analysis receipts, and Linux orphan reaping ([#156](https://github.com/oakimov/cursor-opencode-provider/pull/156)).
- Image input follows live model probes instead of Cursor's list flag (Grok 4.7, Composer 2.5, Kimi K2.7 Code; Kimi K3 text-only) ([#157](https://github.com/oakimov/cursor-opencode-provider/pull/157), [@thaoran](https://github.com/thaoran)).
- Oversized conversation images are skipped with a note instead of failing the turn.
- Stopping while preparing a tool image ends the held Run.
- Followers of a denied or interrupted file change stay cancelled before tool-count discovery ([#154](https://github.com/oakimov/cursor-opencode-provider/pull/154), [@oakimov](https://github.com/oakimov)).
- Tool steps close promptly when an edit reuses its permission-read call ID ([#152](https://github.com/oakimov/cursor-opencode-provider/pull/152), [@nkoynov](https://github.com/nkoynov)).
- Held tool calls no longer stick after rejected reads, queued withdrawals, or post-split edit denials ([#152](https://github.com/oakimov/cursor-opencode-provider/pull/152)).
- In a file-change step, later calls wait until the change finishes and cancel if it is denied ([#151](https://github.com/oakimov/cursor-opencode-provider/issues/151), [discussion #145](https://github.com/oakimov/cursor-opencode-provider/discussions/145), [@nkoynov](https://github.com/nkoynov)).
- Host notes acknowledged during a tool wait survive restart ([#153](https://github.com/oakimov/cursor-opencode-provider/issues/153), [@nkoynov](https://github.com/nkoynov)).
- OpenCode 2 mid-turn foreign compaction restores host notes on the next Cursor request ([#131](https://github.com/oakimov/cursor-opencode-provider/issues/131), [@nkoynov](https://github.com/nkoynov)).
- Spurious conversation-only checkpoint spikes no longer force host compaction ([#139](https://github.com/oakimov/cursor-opencode-provider/issues/139)).
- Input-image Runs resume after drops without re-saving copies every turn; same-name copies keep unique hashed names ([#138](https://github.com/oakimov/cursor-opencode-provider/issues/138), [#137](https://github.com/oakimov/cursor-opencode-provider/pull/137), [@nkoynov](https://github.com/nkoynov), [@moritzWa](https://github.com/moritzWa)).
- Offline DNS/routing failures wait up to 3 h without spending the retry budget ([#142](https://github.com/oakimov/cursor-opencode-provider/issues/142), [#143](https://github.com/oakimov/cursor-opencode-provider/pull/143), [@moritzWa](https://github.com/moritzWa)).
- Assistant messages estimate output/reasoning on tool steps and reconcile at turn-end ([#144](https://github.com/oakimov/cursor-opencode-provider/pull/144), [@nkoynov](https://github.com/nkoynov)).
- Run requests advertise only gzip response compression ([@nkoynov](https://github.com/nkoynov)).
- OpenCode 2 Location remounts resume the saved conversation instead of cold history ([@nkoynov](https://github.com/nkoynov)).
- Evicted session bindings no longer restore stale Location snapshots ([#135](https://github.com/oakimov/cursor-opencode-provider/issues/135), [@nkoynov](https://github.com/nkoynov), [@oakimov](https://github.com/oakimov)).
- Failed conversation saves invalidate the old snapshot without allocating; the next turn rebuilds from host history ([#135](https://github.com/oakimov/cursor-opencode-provider/issues/135)).
- Managed shell output drops terminal-record footers and post-handoff stdout ([#128](https://github.com/oakimov/cursor-opencode-provider/pull/128), [#130](https://github.com/oakimov/cursor-opencode-provider/issues/130), [@oakimov](https://github.com/oakimov), [@nkoynov](https://github.com/nkoynov)).
- OpenCode 2 rebases after another provider's successful summary ([#124](https://github.com/oakimov/cursor-opencode-provider/pull/124), [@moritzWa](https://github.com/moritzWa)).
- OpenCode 2.1.4 waits for cold-cache model discovery before first selection ([#91](https://github.com/oakimov/cursor-opencode-provider/issues/91)).
- Plan saves in host history keep their owed CreatePlan reply ([#125](https://github.com/oakimov/cursor-opencode-provider/pull/125)).
- Completed inline tool-catalog lookups no longer block recovery after saved host results.
- Delayed pre-result checkpoints cannot resume completed host work until Cursor acknowledges the result.
- OpenCode 2 shell approvals survive disposal of another project's plugin setup ([#118](https://github.com/oakimov/cursor-opencode-provider/pull/118), [@nkoynov](https://github.com/nkoynov)).

## [0.8.5] - 2026-10-25

### Fixed

- Wrapped shell commands retain their real exit status in OpenCode and rebuilt model history. Hard timeouts exit 124; background handoffs exit 0. Host exit notices stay out of live stdout, adjacent text blocks preserve their bytes, and invalid terminal statuses fail closed. ([#115](https://github.com/oakimov/cursor-opencode-provider/pull/115), [@nkoynov](https://github.com/nkoynov))
- Edit rows show Cursor's own completion or error when no host write runs, including failures after an authorized read. Rows deferred to another tool step stay unfailed; a terminal Run closes them as unfinished, and a refused exec as failed with the refusal reason. A binary write staged for the image save tool hands its row to that tool. Display-only failure labels do not read target files. ([#117](https://github.com/oakimov/cursor-opencode-provider/pull/117), [@nkoynov](https://github.com/nkoynov))

## [0.8.4] - 2026-10-24

### Changed

- GPT-5.4, GPT-5.5 and GPT-5.6 Luna/Sol/Terra pricing no longer includes separate rates above 200k context, matching Cursor's model docs

### Fixed

- Typing freeform feedback on an emulated CreatePlan approval continues the turn in plan mode and preserves the full text, including quoted review questions. Malformed approval results fail closed; No cannot be overridden by another approval in the same result batch ([#111](https://github.com/oakimov/cursor-opencode-provider/pull/111))
- Declining or dismissing plan execution ends the current turn and keeps the plan agent; late tool requests cannot continue the self-test or start implementation ([#111](https://github.com/oakimov/cursor-opencode-provider/pull/111))
- OpenCode 2 image saves and optional todo tools assert native permissions for the executing session and agent, including path exceptions and rejection; missing permission APIs fail closed. Image saves recheck their target after approval to prevent directory redirection while waiting
- Existing-file edit prerequisites require an authorized native read before supplying complete contents; large-file edits retain their complete source without bypassing read permissions
- Cursor's private Git diff exec directs the model to the native permission-checked shell instead of running Git inside the provider
- Debug logs recognize Cursor's appended user-message updates after context injection while preserving replay protection
- A shell command sent to `glob`, `grep`, `read`, `write`, or `edit` is refused as a misplaced command instead of being dropped and reported as a missing `pattern` or path
- A CreatePlan approval shows the saved plan in the transcript immediately above the question, including when the model already streamed text or reasoning
- SwitchMode, CreatePlan and GenerateImage follow Cursor's advertised direct or dynamic invocation route, so successful discovery no longer leads to an invented direct call or a false unavailable skip ([#110](https://github.com/oakimov/cursor-opencode-provider/issues/110))
- Native tool guidance treats each tool's route as separate per turn, making failed CreatePlan lookups in namespace `cursor`, before plan mode or after the plan turn supplies it directly, much less likely after a dynamically listed SwitchMode ([#111](https://github.com/oakimov/cursor-opencode-provider/pull/111))
- A session edit deny saves and shows the plan, then ends its turn before any queued tool can run on OpenCode 1.x and 2.0. Lifting the deny restores normal approval. Unreadable session rules block CreatePlan and implementing mode switches without interrupting ordinary requests ([#110](https://github.com/oakimov/cursor-opencode-provider/issues/110), [#111](https://github.com/oakimov/cursor-opencode-provider/pull/111), reported by [@nkoynov](https://github.com/nkoynov))
- Cursor interactions use the current permitted tools even when the cached catalog retains a removed tool; saving a denied plan prevents replay after a dropped stream ([#111](https://github.com/oakimov/cursor-opencode-provider/pull/111))
- Current session permissions supersede deferred permission reminders after a restart or queued injection, including when an earlier request already lifted the deny; failed or duplicate deliveries do not consume that correction ([#111](https://github.com/oakimov/cursor-opencode-provider/pull/111))
- Approving a plan ends the old plan Run before the native build turn starts, preventing duplicate approval prompts and tool execution under the old agent ([#111](https://github.com/oakimov/cursor-opencode-provider/pull/111))
- The debug log no longer reports a Run the provider closed itself as "aborted by remote" or, on OpenCode 2.0's Bun runtime, as an `NGHTTP2_CANCEL` stream error
- The "no global edit deny" note reaches Cursor only when it replaces a deny reminder, instead of after every tool step or restart
- A Cursor switch to its read-only Ask mode (`chat`, `ask`, `search`) keeps the current OpenCode agent instead of selecting build, is allowed under a session edit deny, and `ask`/`search` now get Ask-mode guidance instead of permission to implement
- On OpenCode 2.0, a Cursor-initiated plan or build switch waits for its matching plan-mode reminder, ignoring unrelated background notices, to prevent duplicate reminders; selecting the current agent keeps the running turn
- The turn after a plan-mode switch keeps the previous context as its cached prefix, including after a restart, instead of reporting it all as uncached input; the cancelled Run before it now logs a cache diagnosis
- A Run that drops right after OpenCode's tool results rebuilds the turn from history instead of failing with "automatic retry unsafe"; calls Cursor ran itself still end the turn ([#112](https://github.com/oakimov/cursor-opencode-provider/issues/112), reported by [@nkoynov](https://github.com/nkoynov))
- A history rebuild that cannot fit the model's context reaches OpenCode as a context overflow, so it compacts the session instead of retrying until "Cursor Run setup failed" ([#113](https://github.com/oakimov/cursor-opencode-provider/issues/113), reported by [@nkoynov](https://github.com/nkoynov))
- Post-result recovery also recognizes unary shell calls; malformed tool lifecycle updates cannot authorize a history rebuild ([#114](https://github.com/oakimov/cursor-opencode-provider/pull/114))

## [0.8.3] - 2026-10-18

### Added

- Muse Wonder pricing, context, and capability metadata from Cursor's model docs

### Fixed

- A Cursor Task with attached files hands the subagent exact file paths to open itself, keeps Cursor's description, and avoids extra parent reads, including runtime metadata attachments; unstatable attachments report failure ([#82](https://github.com/oakimov/cursor-opencode-provider/issues/82), based on a fix by [@nkoynov](https://github.com/nkoynov))
- Shell results preserve whitespace when removing internal wrapper markers, retain partial output on stream failures, and keep successful timeout-shaped output unchanged in both native host projections ([#98](https://github.com/oakimov/cursor-opencode-provider/pull/98))
- Like Cursor CLI, a shell call that fails in OpenCode, such as one in a missing working directory, reaches Cursor once as stderr instead of as both stdout and stderr, in streamed and unary shell results ([#101](https://github.com/oakimov/cursor-opencode-provider/issues/101), reported by [@nkoynov](https://github.com/nkoynov))
- Shell output reaches the model exactly as the command printed it, as with Cursor CLI. Lines such as branch names, `#!/bin/sh` or `PREFIX=/usr/local` were prefixed with the workspace path, and relative paths printed after a `cd` pointed at the wrong directory ([#96](https://github.com/oakimov/cursor-opencode-provider/issues/96), based on [#54](https://github.com/oakimov/cursor-opencode-provider/pull/54) by [@nkoynov](https://github.com/nkoynov))
- After a restart, a turn that resumes a saved conversation no longer attaches every image in the session's history again, and an image you attach is not sent again as history on the next turn ([#78](https://github.com/oakimov/cursor-opencode-provider/pull/78) by [@nkoynov](https://github.com/nkoynov), [#75](https://github.com/oakimov/cursor-opencode-provider/issues/75))
- On OpenCode 1.x, GPT edits keep existing CRLF line endings even when Cursor sends the replacement as LF ([#81](https://github.com/oakimov/cursor-opencode-provider/pull/81) by [@nkoynov](https://github.com/nkoynov))
- Patch conversions preserve blank lines and reject paths or file content they cannot preserve exactly
- On OpenCode 1.x and 2, file writes and edits use the current turn's permitted tools after a model switch; OpenCode 2 GPT models use `patch` instead of first failing on `write` ([#81](https://github.com/oakimov/cursor-opencode-provider/pull/81) by [@nkoynov](https://github.com/nkoynov), [#80](https://github.com/oakimov/cursor-opencode-provider/issues/80))
- On OpenCode 2, Stop stops the Cursor Run instead of leaving it generating, or waiting for a tool result, until your next message ([#58](https://github.com/oakimov/cursor-opencode-provider/pull/58) by [@nkoynov](https://github.com/nkoynov))
- A Run whose stream is cancelled mid-generation, as OpenCode 1.x does on Stop, is cancelled at Cursor so the next message resumes from where it stopped, and a tool result Cursor has withdrawn is no longer sent back ([#58](https://github.com/oakimov/cursor-opencode-provider/pull/58) by [@nkoynov](https://github.com/nkoynov))
- A turn stopped mid-step keeps its Cursor conversation and prompt cache at the next message, also after a restart ([#58](https://github.com/oakimov/cursor-opencode-provider/pull/58) by [@nkoynov](https://github.com/nkoynov), [#74](https://github.com/oakimov/cursor-opencode-provider/issues/74))
- On OpenCode 2, plain-text steers without files or skills can reach Cursor during a background-shell wait; queued messages are preserved after Stop and mixed tool continuations, and answered copies are deduplicated across restarts and retries while preserving later identical requests and neighboring attachments ([#57](https://github.com/oakimov/cursor-opencode-provider/pull/57) by [@nkoynov](https://github.com/nkoynov))
- On OpenCode 2, a steer that Cursor took after tool results is no longer sent twice when its Run drops and cannot be recovered; the retried step rebuilds from host history ([#92](https://github.com/oakimov/cursor-opencode-provider/pull/92) by [@nkoynov](https://github.com/nkoynov))
- Large file writes stay alive while Cursor is composing them and sending frames; like Cursor CLI, an active Run with no pending host work now retries after 30 seconds of complete silence ([#66](https://github.com/oakimov/cursor-opencode-provider/issues/66))
- Long-running tools keep their Cursor Run alive with the same exec heartbeats Cursor CLI sends
- Errors show Cursor's own explanation (for example "Request blocked by Anthropic …"), and a request Cursor marks as not retryable is no longer retried by OpenCode (OpenCode 2 sent it 11 times in testing; OpenCode 1.x resent a used-up usage limit five more times because of its message wording)
- Like Cursor CLI, errors that need your action (usage or rate limits, sign-in, pricing, API key, outdated client), a bare `permission_denied`, and authentication failures, including those before a Run opens, end the turn instead of being retried; on OpenCode 1.x this also covers final `internal`/`unknown` errors. Final Cursor details take precedence over token renewal ([#97](https://github.com/oakimov/cursor-opencode-provider/pull/97))
- Once the provider spends its retry budget, or cannot replay a Run without repeating a tool call or other side effect, OpenCode no longer starts another retry loop ([#97](https://github.com/oakimov/cursor-opencode-provider/pull/97))
- Like Cursor CLI, a Run that drops or stalls after showing only text or reasoning, before Cursor saved a checkpoint, is retried by OpenCode instead of ending the turn, and the request reaches Cursor in that retry instead of with your next message. A retry after a checkpoint resumes the turn's latest checkpoint, and two resumes that save nothing end the turn ([#100](https://github.com/oakimov/cursor-opencode-provider/issues/100), reported by [@nkoynov](https://github.com/nkoynov))
- Retry counts now follow Cursor CLI: up to 10 transport retries (including streams that end without `turn_ended`) and 3 server retries per user turn, shared across checkpoints and OpenCode retries, including OpenCode 2's interruption notices with appended host reminders. `CURSOR_ENDLESS_RETRIES=1` or `true` bypasses count limits while preserving replay guards and the no-progress and stall cutoffs ([#103](https://github.com/oakimov/cursor-opencode-provider/pull/103))
- A dropped or stalled Run with an unfinished tool display row can be retried when no exec or started tool lifecycle arrived; the row closes without executing a tool ([#103](https://github.com/oakimov/cursor-opencode-provider/pull/103))
- Tool recovery accepts checkpoints received while a completed result drains, and retains completed results across resumed Runs even when exec IDs restart ([#103](https://github.com/oakimov/cursor-opencode-provider/pull/103))
- Interrupted Runs retain their checkpoint across credential renewal, including a rejected login on an untouched resumed attempt. A drop immediately after completed tools can recover from complete host history before new output, without resuming a checkpoint predating their results. Other stateful activity remains a replay barrier. Follow-ups accept checkpoints received while opening the new Run. An ambiguous replacement upload ends the turn instead of retrying through an older checkpoint, including in endless mode ([#103](https://github.com/oakimov/cursor-opencode-provider/pull/103))
- On macOS, a shell command that printed nothing before being moved to the background no longer reports `head: illegal byte count -- 0`
- A tool that is still running no longer lets its Cursor Run expire at the inactivity limit. The Run stays open until the tool finishes, for up to four hours from when that tool started
- An edit Cursor starts announcing shows its tool row while the arguments are still streaming. If that call never runs, the row closes instead of being left for the host to execute. Edits of files outside the workspace, or of files the provider cannot read, open no row before OpenCode's `read` of that file, and an edit of an empty file shows its `write` row, so neither leaves a failed edit row behind. When the call still runs as a different tool, such as a rewrite with unchanged content that stays a `write`, the row completes and names that tool instead of reporting a failure ([#73](https://github.com/oakimov/cursor-opencode-provider/issues/73), [#106](https://github.com/oakimov/cursor-opencode-provider/issues/106), based on a fix by [@nkoynov](https://github.com/nkoynov))
- A message Cursor never checkpointed is sent again ahead of the next message on the same conversation. Stopping the turn, or a rebuild from the host's history, drops it. It also survives an OpenCode restart after the failed turn, and repeated failed retries no longer add the same interruption note again each time ([#66](https://github.com/oakimov/cursor-opencode-provider/issues/66))
- On OpenCode 2, a title or summary request sent while a tool is still running no longer cancels the Cursor Run waiting on that tool
- While a tool runs, the provider answers Cursor's blob requests and stop requests at once, as Cursor CLI does, instead of after the tool finishes
- A large request, such as the first one after a restart in a session with screenshots, no longer fails with "backpressure drain failed" when it takes more than 5 s to upload; stopping a turn also cancels initial, tool-result, and replacement uploads at once ([#75](https://github.com/oakimov/cursor-opencode-provider/issues/75), based on [#77](https://github.com/oakimov/cursor-opencode-provider/pull/77) by [@nkoynov](https://github.com/nkoynov))
- A headless process now exits after its last Cursor Run instead of hanging on the idle cached HTTP/2 connection ([#88](https://github.com/oakimov/cursor-opencode-provider/pull/88) by [@willowite](https://github.com/willowite), [#87](https://github.com/oakimov/cursor-opencode-provider/issues/87))
- A new Run no longer fails at its start with `NGHTTP2_ENHANCE_YOUR_CALM` while other Runs on the same connection are still uploading large requests, and on Node a single large request no longer fails the same way on a slow uplink ([#76](https://github.com/oakimov/cursor-opencode-provider/issues/76), based on [#79](https://github.com/oakimov/cursor-opencode-provider/pull/79) by [@nkoynov](https://github.com/nkoynov))
- Unsupported effort hints keep an advertised default tuple, and model discovery and explicit selections reject duplicate parameter ids ([#84](https://github.com/oakimov/cursor-opencode-provider/pull/84) by [@willowite](https://github.com/willowite))
- Synthetic context model entries retain Cursor's declared default effort when the default is a Fast variant or belongs to another max tier ([#86](https://github.com/oakimov/cursor-opencode-provider/pull/86) by [@willowite](https://github.com/willowite))
- Grok 4.7, 4.6 and 4.5 now run Cursor's declared default level (High) when no reasoning effort is configured; before, they ran at the lowest level because Cursor's default is a Fast variant that the resolver skips ([#86](https://github.com/oakimov/cursor-opencode-provider/pull/86) by [@willowite](https://github.com/willowite))
- A configured reasoning effort now reaches models whose Cursor parameter is `reasoning_effort` (Grok 4.7, Gemini 3.8 Flash, Gemini 4 Argon, Claude Sonnet 5.5 and Haiku 5.5); before, only models with an `effort` or `reasoning` parameter honored it and the others always ran Cursor's default variant ([#84](https://github.com/oakimov/cursor-opencode-provider/pull/84) by [@willowite](https://github.com/willowite))
- Grok 4.7's 500k variants run in max mode instead of failing with `Cursor API error (code=not_found)`; max mode now follows the max-mode flag Cursor sets on each variant, as Cursor CLI does, instead of only a 1m context. A `maxMode` option without a picked variant lands on the model's declared max default even when Cursor declares a Fast variant (Grok 4.7 500k High, GPT-5.2 High). The model list is fetched again once after upgrading ([#67](https://github.com/oakimov/cursor-opencode-provider/issues/67))
- Grok 4.7's 500k variants have separate `-500k` and `-500k-fast` model entries with matching context limits and pricing ([#95](https://github.com/oakimov/cursor-opencode-provider/pull/95))
- Effort hints stay in the requested context tier and Fast-only max tiers remain selectable ([#95](https://github.com/oakimov/cursor-opencode-provider/pull/95))
- Models Cursor reports as not supporting non-max mode run every variant in max mode, as Cursor CLI does ([#95](https://github.com/oakimov/cursor-opencode-provider/pull/95))
- A configured reasoning effort changes only the effort of Cursor's default variant; Claude models with a thinking parameter no longer switch to their non-thinking variant ([#95](https://github.com/oakimov/cursor-opencode-provider/pull/95))
- Unmarked 1M variants retain their max-mode fallback after model discovery and cache reload; explicit non-max markers remain authoritative ([#95](https://github.com/oakimov/cursor-opencode-provider/pull/95))
- Saved 500k variant selections on base and Fast model entries remain available after upgrading; dedicated 500k entries still provide the full host context budget ([#95](https://github.com/oakimov/cursor-opencode-provider/pull/95), reported by [@nkoynov](https://github.com/nkoynov))
- With a long OpenCode cache path, Cursor's project folder (agent tools, terminals, generated assets) stays inside the cache's `projects` directory instead of being created next to the cache directory; project folders that already worked keep their names ([#102](https://github.com/oakimov/cursor-opencode-provider/issues/102), reported by [@nkoynov](https://github.com/nkoynov))

## [0.8.2] - 2026-10-15

### Added

- Gemini 4 Argon pricing, context, and capability metadata from Cursor's model docs

### Changed

- A new session runs workspace discovery (`git status`) once instead of separately for its title and its first turn ([#49](https://github.com/oakimov/cursor-opencode-provider/pull/49))
- OpenCode 2 with several projects open renews a Cursor login and looks up its agent host once per process instead of once per project ([#70](https://github.com/oakimov/cursor-opencode-provider/pull/70))
- Debug log: `finish:` and usage-validation counters are labelled by source (`raw*`, `occupancy*`, `est*`), `rawReadVsPriorContext` is shown as a multiple (`3.00x`), and cache diagnoses say why a Run started cold (`coldReason`) ([#49](https://github.com/oakimov/cursor-opencode-provider/pull/49))
- Pull request reviews follow the repository review rubric (`docs/review-rules.md`), including blocker checks for secrets, entrypoints, provider boundary, and protocol evidence

### Fixed

- Background shells write their output as it arrives, and their real exit status, to the terminal file Cursor polls, including after cancellation, a hard timeout or a killed supervisor ([#51](https://github.com/oakimov/cursor-opencode-provider/pull/51) by [@nkoynov](https://github.com/nkoynov), [#48](https://github.com/oakimov/cursor-opencode-provider/issues/48))
- Shell commands that finish inside their foreground window report their real exit code ([#51](https://github.com/oakimov/cursor-opencode-provider/pull/51) by [@nkoynov](https://github.com/nkoynov))
- A shell command that reaches its hard timeout is reported as timed out, not as a background job, even while it is still being stopped ([#51](https://github.com/oakimov/cursor-opencode-provider/pull/51) by [@nkoynov](https://github.com/nkoynov))
- Shell output that happens to look like the provider's result lines no longer changes the reported outcome ([#51](https://github.com/oakimov/cursor-opencode-provider/pull/51) by [@nkoynov](https://github.com/nkoynov))
- Cursor's shell commands use OpenCode's configured shell instead of sometimes falling back to `$SHELL` ([#51](https://github.com/oakimov/cursor-opencode-provider/pull/51) by [@nkoynov](https://github.com/nkoynov))
- On OpenCode 2, shell commands started with OpenCode's own `background` option stay OpenCode background jobs, and their completion notice continues the Cursor turn without running the command again ([#51](https://github.com/oakimov/cursor-opencode-provider/pull/51) by [@nkoynov](https://github.com/nkoynov))
- On OpenCode 2, identical shell commands started at the same time no longer take each other's background handling ([#51](https://github.com/oakimov/cursor-opencode-provider/pull/51) by [@nkoynov](https://github.com/nkoynov))
- Cursor's tool-catalog files and terminal polling no longer trigger file or directory approval prompts ([#51](https://github.com/oakimov/cursor-opencode-provider/pull/51) by [@nkoynov](https://github.com/nkoynov))
- On OpenCode 2, denied or failed reads, writes, deletes and shell commands reach Cursor as failures instead of successes ([#51](https://github.com/oakimov/cursor-opencode-provider/pull/51) by [@nkoynov](https://github.com/nkoynov), [#63](https://github.com/oakimov/cursor-opencode-provider/issues/63))
- Reads Cursor sends through MCP reach OpenCode's `read` tool for directories and missing paths, with its permission prompt, instead of failing ([#51](https://github.com/oakimov/cursor-opencode-provider/pull/51) by [@nkoynov](https://github.com/nkoynov))
- A new message after you reject or interrupt a tool keeps the Cursor conversation when Cursor confirms the cancellation, and otherwise rebuilds it from OpenCode history instead of reusing a stale checkpoint ([#51](https://github.com/oakimov/cursor-opencode-provider/pull/51) by [@nkoynov](https://github.com/nkoynov))
- Cursor is told where past chats live only when `CURSOR_AGENT_TRANSCRIPTS_FOLDER` points to an existing directory ([#51](https://github.com/oakimov/cursor-opencode-provider/pull/51) by [@nkoynov](https://github.com/nkoynov), [#69](https://github.com/oakimov/cursor-opencode-provider/issues/69))
- On OpenCode 1.x, a shell command that timed out still reaches Cursor as timed out when its result is replayed from history, such as after a restart ([#51](https://github.com/oakimov/cursor-opencode-provider/pull/51))
- Instruction and skill updates OpenCode adds after a tool result, such as a nested `AGENTS.md` picked up by a read, reach the model in the same turn instead of leaking into the read's content or being dropped; an update Cursor does not take is sent with the next message ([#49](https://github.com/oakimov/cursor-opencode-provider/pull/49) by [@nkoynov](https://github.com/nkoynov))
- On OpenCode 2, a nested `AGENTS.md` loaded mid-step no longer restarts the Cursor turn, and updates added between messages, such as MCP server instructions, are no longer dropped ([#49](https://github.com/oakimov/cursor-opencode-provider/pull/49) by [@nkoynov](https://github.com/nkoynov))
- On a slow or broken connection, tool results and the reads the provider answers itself are no longer dropped, sent twice or replayed half-written ([#49](https://github.com/oakimov/cursor-opencode-provider/pull/49) by [@nkoynov](https://github.com/nkoynov))
- A rebuilt Cursor conversation (after compaction, an interrupted turn, a restart without saved state, or a return from another model) keeps your `AGENTS.md`, skills and subagents instead of losing them for the rest of the session ([#49](https://github.com/oakimov/cursor-opencode-provider/pull/49))
- A tool waiting on a permission or question prompt keeps its Cursor turn however long you take to answer, instead of losing it after 10 minutes ([#49](https://github.com/oakimov/cursor-opencode-provider/pull/49))
- A `git status` that fails or times out is reported to Cursor as incomplete instead of as a clean working tree ([#49](https://github.com/oakimov/cursor-opencode-provider/pull/49))
- The first Cursor request after a restart no longer waits for every saved conversation to be decompressed ([#68](https://github.com/oakimov/cursor-opencode-provider/issues/68))
- Saved conversations expire on a long-running server without a restart, including snapshots in an older cache format and files left by an interrupted save ([#72](https://github.com/oakimov/cursor-opencode-provider/pull/72))
- Saved and restored conversations no longer keep a second copy of their state in memory for the life of the process ([#72](https://github.com/oakimov/cursor-opencode-provider/pull/72))
- On OpenCode 2, new Runs use the current Cursor login even when OpenCode's generic loader set up the SDK first ([#70](https://github.com/oakimov/cursor-opencode-provider/pull/70))
- A rejected Cursor login stays rejected between renewal attempts, unusable renewal responses back off, and a forced renewal uses its new token even when the expiry is unchanged ([#70](https://github.com/oakimov/cursor-opencode-provider/pull/70))
- Session cost on OpenCode 1.x and 2 follows Cursor's billing: an estimate during the turn, reconciled at Cursor's published rates when it ends (OpenCode 1.x showed $0, and OpenCode 2 billed every tool step as a new prompt) ([#71](https://github.com/oakimov/cursor-opencode-provider/pull/71))
- The debug log's usage validation no longer counts the footer's output token twice, and reports a mismatch when its total differs from what was sent ([#71](https://github.com/oakimov/cursor-opencode-provider/pull/71))

## [0.8.1] - 2026-10-08

### Added

- Cursor models see host skills the way Cursor presents them: RequestContext `agent_skills` with each skill's file path and description (no content), so matching skills can be loaded by reading the file when the host advertises `skill` ([#62](https://github.com/oakimov/cursor-opencode-provider/pull/62) by [@nkoynov](https://github.com/nkoynov))
- Claude Haiku 5.5 pricing, context, and capability metadata from Cursor's model docs

### Changed

- External contributions are welcome again; PR descriptions must stay concise and human-readable
- CreatePlan writes plans where OpenCode keeps them: the session's own plan file on OpenCode 1.x (`.opencode/plans/` in a git project, otherwise the data `plans/` folder) and the Plan directory (`~/.opencode/plan`) on OpenCode 2.0, instead of a provider-chosen folder
- Cursor follows the OpenCode agent on every turn, as Cursor CLI does: choosing `plan` in OpenCode's agent picker puts Cursor in plan mode, and leaving it returns Cursor to agent mode
- Cursor SwitchMode into plan mode moves the session to OpenCode's `plan` agent once the turn ends (OpenCode 2.0, and 1.x without `plan_enter`)
- In plan mode without a host `plan_exit`, CreatePlan shows the plan and asks through `question` whether to start implementing; Yes switches to the build agent and continues. Under the `plan` agent with `plan_exit`, CreatePlan writes the session plan file and runs that review instead; a host plan-stage tool receives the plan directly
- `cursor-opencode-provider/image-save` accepts `ask: null` for hosts without a permission prompt (the image is written after containment only); a missing `ask` is still refused

### Fixed

- Recovery Runs remember detached tool images without resending them on later turns; progress-only reopens use the current Run ID for host instruction updates
- Tool images stay with the correct result; unreadable or oversized images are reported without blocking other results, and recovery retains supported image formats
- Host instruction updates survive image reads, and declined tool calls return errors instead of successes
- Images returned by MCP tools reach the model in the same turn instead of after the next user message ([#46](https://github.com/oakimov/cursor-opencode-provider/pull/46) by [@nkoynov](https://github.com/nkoynov), [#45](https://github.com/oakimov/cursor-opencode-provider/issues/45))
- Images read with the `read` tool reach the model in the same turn instead of a "Media attached" placeholder ([#42](https://github.com/oakimov/cursor-opencode-provider/pull/42) by [@nkoynov](https://github.com/nkoynov))
- Cursor generations that emit several tool calls in one step now surface them together to OpenCode (instead of finishing after the first), so parallel host tools and subagents can run concurrently ([#44](https://github.com/oakimov/cursor-opencode-provider/issues/44))
- Tool-step and fresh-turn drain timeouts preserve late Cursor frames; interrupted parallel steps return pending tools without replaying already-started host calls
- A slow or failed health-check ping on the shared Cursor connection no longer aborts other chats streaming on it with "automatic retry unsafe" ([#47](https://github.com/oakimov/cursor-opencode-provider/pull/47) by [@moritzWa](https://github.com/moritzWa))
- Canceling a response with no pending tools closes the Cursor Run after its active pump stops, instead of leaving the stream and heartbeat open; tool-result continuations still retain their Run
- Tool-less title and summary Runs advertise an empty tool catalog (matching OpenCode's host-empty title/compaction Sends) instead of re-advertising the sticky set, so Cursor is not tempted to call tools on those turns
- Cache diagnosis labels zero cache-read counters on CreatePlan/SwitchMode turns without inferring cache hits from context size
- Skill locations containing HTML special characters load correctly on OpenCode 1; OpenCode 2 skill catalogs stay scoped to their own project, and structural skill lookups receive the owning session ID
- Cold-start tool-less requests finish without waiting for a sibling tool catalog; titles and summaries containing words such as "unavailable" retain their answer
- Malformed todo lists and question options remain subject to validation instead of silently clearing tasks or inventing choices
- `todowrite` calls that omit `priority` (Cursor TodoWrite shape) get OpenCode's required defaults before host validation, so todo updates no longer fail with `Missing key … ["priority"]`
- `question` calls that omit `header` get a short label from the question text before host validation, so prompts no longer fail with `Missing key … ["header"]`
- Dynamic-catalog guidance names the namespace for host tools (`opencode`) and states that `cursor` holds only Cursor's built-in tools, so a first `skill` lookup no longer fails in the wrong namespace.
- A SwitchMode handoff that starts a new host plan turn explicitly terminates the old Cursor Run before the host switch, preserving its checkpoint and preventing premature CreatePlan calls. Native planning guidance distinguishes direct functions from dynamic discovery; debug logs retain native discovery errors.
- Dynamic tool definitions carry their exact invocation identity and complete outer envelope beside the inner argument schema, so discovery and shortened search results retain required outer call fields.
- Shell calls preserve an advertised description and supply one for native commands when the canonical schema requires it, before required-argument validation.
- Dynamic-call guidance requires complete tool identities on every invocation; file tools reject misplaced shell commands, and debug logs retain server-side MCP validation errors that never reached host execution.
- Interaction guidance no longer advertises native AskQuestion as bridged without `question`, and explicitly skips optional delegation without a canonical `task`/`subagent` executor.
- Tool-less title and summary requests explicitly process supplied context without executing its task, and missing required tool arguments are rejected before host execution with a correlated correction request.
- Stale Cursor token categories no longer appear as current context metadata or cache changes; usage validation marks a retained older breakdown `stale` while checking current occupancy independently.
- Refused exec debug lines include the rejection reason, so partial-read protection can be distinguished from an invalid tool mapping.
- OpenCode 2.0 saves Cursor-generated images through `cursor_image_save` instead of refusing the binary write
- On OpenCode 2.0, an approved plan starts implementing and plans land in the Plan directory even after the plugin is set up for several locations or reloaded; before, disposing an older setup removed the newer one's agent switch and the session stopped after approval
- Assistant text before and after a tool call or plan review is separated into paragraphs instead of running together, so a shown plan's heading renders
- Session titles and summaries contain only the model's answer, not its narration before refused tools or refusal-shaped text after a lifecycle refuse
- A new message that arrives with a plan approval or plan-mode switch no longer discards the Cursor turn that raised it, and one that arrives while Cursor is still answering no longer waits for that unseen answer before starting over
- A new message sent while a plan review, question, or mode switch is still open declines it instead of leaving the earlier Cursor run open
- A pending tool result in a new message reaches its Cursor run before helper detection, so the conversation is kept even when the tool catalog shrank
- Approving a plan is not undone by plan-mode reminders the host appends after the answer, and a failed approval delivery no longer changes the mode or starts implementing
- Native agent switches run once per session at a time and keep a newer request that arrives while one is applying
- On OpenCode 1.x, a SwitchMode in a session's first turn moves it to the `plan` agent too
- Where OpenCode offers no `plan_enter`, the model is told to enter plan mode with Cursor's SwitchMode directly instead of concluding plan mode is unavailable
- With a host plan-stage tool, plan mode is kept while the host still advertises `plan_enter`
- After MCP tools appear mid-turn, the next user message reuses RequestContext instead of rebuilding it
- A Cursor run that fails before showing any output can be retried automatically again: timing, tracing, and progress fields Cursor now sends on ordinary updates no longer mark every run unsafe to retry
- The debug log's turn usage validation no longer reports `status=mismatch` when Cursor's context shrinks between steps
- Cursor models carry a model `family`, so OpenCode can write session titles with its small model (for example GPT-5.6 Luna) instead of the model you are coding with; context/speed suffixes and Kimi minor versions stay in their model's family ([#43](https://github.com/oakimov/cursor-opencode-provider/pull/43) by [@nkoynov](https://github.com/nkoynov))
- A parameterless default variant is labeled distinctly from its model in the picker.

## [0.8.0] - 2026-10-04

### Changed

- Host system context is delivered as a single always-apply rule; the provider no longer rediscovers local `AGENTS.md`, skills, or agent files for Cursor `RequestContext` ([#37](https://github.com/oakimov/cursor-opencode-provider/pull/37))
- RequestContext tool overlay is names-only; full tool definitions are answered from the live host catalog on exec #36 ([#37](https://github.com/oakimov/cursor-opencode-provider/pull/37))

### Fixed

- Cursor browser-login and API-key credentials renew the same way Cursor's own clients do, so long sessions stop failing after token expiry ([#35](https://github.com/oakimov/cursor-opencode-provider/issues/35))
- Cursor conversations stay consistent across OpenCode 2.x subagents, model switches, and host mid-turn notes instead of superseding the held Run or losing tool continuations ([#34](https://github.com/oakimov/cursor-opencode-provider/pull/34))
- Recovered RequestContext and standalone tool catalogs survive restart and lifecycle turns without dropping MCP/tool state

Prior releases before the changelog was introduced are available via git tags (`v0.7.6`, `v0.7.5`, …).
