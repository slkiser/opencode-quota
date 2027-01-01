/** Cursor agent.v1 TimeoutBehavior enum values. */
export declare const CURSOR_TIMEOUT_CANCEL = 1;
export declare const CURSOR_TIMEOUT_BACKGROUND = 2;
/** Private marker for Cursor `background_shell_spawn_args` detach wrappers. */
export declare const BACKGROUND_SHELL_MARKER = "__CURSOR_BACKGROUND_SHELL__";
export type CursorShellPolicy = {
    command: string;
    workingDirectory: string;
    timeoutMs: number;
    timeoutBehavior: number;
    hardTimeoutMs?: number;
    /** Immediate nohup detach for Cursor `background_shell_spawn_args`. */
    backgroundSpawn?: boolean;
    /**
     * OpenCode 2.x expresses soft-bg / spawn via host tool args (`timeout` /
     * `background: true`). Skip supervisor wrappers and managed terminals.
     */
    nativeOpenCode2?: boolean;
    /**
     * A host `shell` call the model made over MCP. Only its background handle is
     * tracked: no wrapper, and the numeric id stays in the result text because
     * that text is all the model sees.
     */
    mcpShell?: boolean;
    /** Advertised terminals dir for synthesizing AwaitShell views on 2.x. */
    terminalsFolder?: string;
    /** OpenCode session id for #150 native notice filtering. */
    sessionKey?: string;
    description?: string;
    classicWatchCacheDir?: string;
    managedTerminalFile?: string;
    managedCommand?: string;
    managedJobDirectory?: string;
    shellPath?: string;
};
export type CursorShellOutcome = {
    kind: "exit";
    code: number; /** The host shows a placeholder for a command that printed nothing. */
    empty?: true;
} | {
    kind: "aborted";
} | {
    kind: "timeout";
    timeoutMs: number;
} | {
    kind: "backgrounded";
    shellId: number;
    pid: number;
    command: string;
    workingDirectory: string;
    msToWait: number;
    reason: 1;
    /** Managed terminal record holding the command's output. */
    outputFile?: string;
};
/**
 * Serialize OpenCode 2 shell creates onto their owning tool call. Call from
 * `execute.before` after `prepareCursorShellArgs`, passing the hook event the
 * host later executes. Every call arms, so an ordinary call cannot take a
 * wrapped call's adapter; `prepareCursorShellCreate` releases the holder at
 * its create. Only a create whose command a `create.before` hook rewrote
 * cannot be attributed; that call keeps its own command's lane until
 * `execute.after` or its failure.
 */
export declare function armCursorShellCreate(toolCallId: string, call: {
    readonly input: unknown;
}): Promise<void>;
/** Release a create-before arm when the call is claimed, fails, or finishes. */
export declare function disarmCursorShellCreate(toolCallId: string): void;
/** Track OpenCode's configured shell from the classic config hook. */
export declare function setCursorShellPath(shell: string | undefined, directory?: string): void;
/** The executable selected by native OpenCode config, with its POSIX fallback. */
export declare function resolveCursorShellPath(shell?: string, directory?: string): string;
/**
 * Mirror the relevant part of OpenCode Shell.acceptable(): fish/nu are denied,
 * then POSIX falls back to bash when installed and `/bin/sh` otherwise.
 */
export declare function resolveCursorShellKind(shell?: string | undefined): "bash" | "zsh" | "sh" | "dash" | "other";
export declare function shellPolicyFromMetadata(metadata: Record<string, unknown> | undefined): CursorShellPolicy | undefined;
/** Register a Cursor shell request before OpenCode executes its emitted tool call. */
export declare function registerCursorShellCall(toolCallId: string, metadata: Record<string, unknown> | undefined): void;
/**
 * F11 / soft-background helper.
 *
 * Run a Cursor soft-background command for its foreground window, then leave
 * it detached (`nohup`) if still alive. The sentinel is removed by the after
 * hook before OpenCode stores/renders the result.
 *
 * This approximates Cursor's TIMEOUT_BACKGROUND semantics through OpenCode's
 * foreground-only bash tool. Residual: after OpenCode returns, the child (and
 * optional hard-timeout watchdog) may still be running; this provider does not
 * reap leftover processes — cleanup is left to the user / OS.
 */
export declare function buildSoftBackgroundCommand(policy: CursorShellPolicy): string;
/**
 * F11 / background_shell_spawn_args helper.
 *
 * OpenCode's bash tool is foreground-only. Detach the requested command inside
 * that one foreground call (`nohup … &`) and print a private marker containing
 * the spawned PID and log path. With stdin and all output redirected, the host
 * shell can return immediately instead of retaining OpenCode's tool pipe.
 *
 * Residual: the detached child is not reaped by this provider after OpenCode
 * completes the tool call; cleanup is left to the user / OS.
 */
export declare function buildBackgroundShellCommand(command: string, shellPath?: string): string;
/**
 * OpenCode 2.x cancel-on-timeout helper.
 *
 * The host backgrounds a foreground command at its timeout instead of killing
 * it. This wrapper owns Cursor's deadline: stop the payload at `timeoutMs` and
 * emit a private timeout sentinel. No soft handoff / BACKGROUND marker.
 */
export declare function buildCancelTimeoutCommand(policy: CursorShellPolicy): string;
/**
 * Prepare OpenCode Bash args before execution when Cursor requested wrapping.
 *
 * bash/zsh source the shell.env injector, so the original command remains in
 * OpenCode's permission/UI state. sh/dash ignore those startup variables;
 * managed jobs expose the complete launcher and payload for host approval.
 *
 * background_shell_spawn may already contain the inline non-plugin fallback.
 * The classic hook replaces it with the original command (bash/zsh) or the
 * inline managed launcher (sh/dash), avoiding duplicate execution.
 */
export declare function prepareCursorShellArgs(toolCallId: string, args: Record<string, unknown>, options?: {
    preferWrapperCommand?: boolean;
    deferToShellHook?: boolean;
    shellPath?: string;
}): void;
/** Restore the model-facing command in OpenCode's completed tool title. */
export declare function cursorShellOriginalCommand(toolCallId: string): string | undefined;
/** Drop injector temp files for a finished/abandoned Cursor shell call. */
export declare function releaseCursorShellEnv(toolCallId: string): void;
/**
 * Env vars for OpenCode's shell.env hook. bash/zsh execute the injector; the
 * same materialized wrapper backs the direct-command sh/dash fallback.
 */
export declare function cursorShellEnvForCall(toolCallId: string | undefined): Record<string, string> | undefined;
/**
 * OpenCode 2.5.1 calls create.before before its permission scanner, then
 * spawns the selected executable with [-c, command], or for zsh with
 * [+o, nomatch, -c, command] (`ShellSelect.args`). Preserve that command
 * and the shell basename the scanner uses. The adapter runs only after host
 * approval, and uses the host's selected executable and options for the
 * actual payload.
 * Sources at upstream v2.5.1: packages/core/src/shell.ts:960-985,
 * packages/core/src/tool/plugin/shell.ts:376-411 (`prepare`) and
 * packages/core/src/shell/select.ts:173-180 (`args`).
 */
export declare function prepareCursorShellCreate(event: {
    command: string;
    cwd: string;
    shell: string;
    env: Record<string, string | undefined>;
}): void;
/**
 * Turn a stored timeout display back into OpenCode's own timeout block, so a
 * replayed result parses as the timeout it was after its saved outcome is gone.
 */
export declare function restoreOpenCodeTimeout(display: string, timeoutMs: number): string;
/** The timeout recorded for a call whose result has not been consumed yet. */
export declare function cursorShellTimeoutMs(toolCallId: string): number | undefined;
/**
 * Merge OpenCode 2.x structured shell fields into the capture metadata bag
 * the after-hook already passes (`exit`, …).
 */
export declare function mergeShellCaptureMetadata(metadata: Record<string, unknown> | undefined, structured?: Record<string, unknown>): Record<string, unknown> | undefined;
/**
 * Strip private wrapper sentinels / OpenCode timeout envelopes for display.
 * Does not record outcomes — use {@link captureCursorShellResult} for that.
 *
 * OpenCode 2.0 `Tool.Result.output` is structured (an object for shell), not
 * a string. Non-string input is returned unchanged so the 2.0 after-hook can
 * pass structured output through safely.
 */
export declare function sanitizeCursorShellDisplayOutput(output: string, policy?: CursorShellPolicy, capturedOutcome?: CursorShellOutcome): string;
/** Sanitize a secondary display string (e.g. Bash `metadata.output`) for a registered call. */
export declare function sanitizeRegisteredCursorShellOutput(toolCallId: string, output: string): string;
/**
 * Capture Bash completion in the classic plugin's after hook. Returns the
 * sanitized output that OpenCode should store and render.
 *
 * Guards non-string output (OpenCode 2.0 structured `Tool.Result.output`)
 * by returning it unchanged.
 */
export declare function captureCursorShellResult(toolCallId: string, output: string, metadata?: Record<string, unknown>): string;
/** Record the host's authoritative error status, even if its SDK drops that flag. */
export declare function captureCursorShellFailure(toolCallId: string, error: unknown): void;
/**
 * OpenCode 2 appends `Exit code: N` as the result's last text block, and shows
 * a placeholder for a command that printed nothing
 * (packages/core/src/shell/result.ts `notice` and `noOutput`, v2.5.1). Cursor
 * gets the code structurally and its stdout is only what the command printed,
 * so the live result drops both, or the suffix the classic projection adds,
 * when they match the captured exit. Stored history keeps them: a rebuilt
 * transcript has no other record of the code.
 */
export declare function withoutHostShellExitNotice(toolCallId: string, output: unknown): unknown;
export declare function hostShellExitNotice(code: number): string;
/** OpenCode 1 keeps the exit only in metadata; give its request projection OpenCode 2's notice. */
export declare function withHostShellExitNotice(output: string, code: number): string;
/** Consume the structured result, with an inline fallback when no plugin hook ran. */
export declare function consumeCursorShellResult(toolCallId: string, output: string): {
    output: string;
    outcome?: CursorShellOutcome;
    error?: string;
};
/** Test/process cleanup. */
export declare function resetCursorShellCalls(): void;
