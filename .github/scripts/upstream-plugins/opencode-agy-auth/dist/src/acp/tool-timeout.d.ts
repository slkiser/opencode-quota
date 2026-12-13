export interface SoftTimeout {
    ms: number;
    source: "option" | "env" | "default";
    clamped: boolean;
}
/**
 * Bridge soft timeout: provider option `toolTimeout` (ms), then `OPENCODE_AGY_TOOL_TIMEOUT_MS`,
 * then the 170 s default. Invalid values are ignored; valid ones are clamped to [1 s, 170 s].
 */
export declare function resolveSoftTimeoutMs(options: Record<string, unknown> | undefined, env: NodeJS.ProcessEnv): SoftTimeout;
