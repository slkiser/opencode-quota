import type { AcpModelInfo } from "./process";
export type ExecFn = (file: string, args: string[], opts?: {
    env?: NodeJS.ProcessEnv;
    timeoutMs?: number;
}) => Promise<{
    stdout: string;
    stderr: string;
}>;
export type AgyProbe = {
    status: "missing";
} | {
    status: "too_old";
    path: string;
    version: string;
} | {
    status: "ready";
    path: string;
    version: string;
} | {
    status: "failed";
    path: string;
    error: string;
};
export declare function compareVersions(a: string, b: string): number;
/**
 * OPENCODE_AGY_PATH wins when set and executable; otherwise `agy` is looked up
 * on PATH (with directly spawnable PATHEXT binaries and standard install
 * fallbacks on Windows). A non-executable override falls back to the PATH lookup.
 */
export declare function resolveAgyPath(env?: NodeJS.ProcessEnv, platform?: NodeJS.Platform): Promise<string | null>;
export declare const defaultExec: ExecFn;
export declare function probeAgy(env?: NodeJS.ProcessEnv, exec?: ExecFn): Promise<AgyProbe>;
/**
 * Parses `agy --output-format stream-json models` NDJSON output. Returns the
 * models from the first `command_result` line, or undefined when no such
 * line exists (unrecognized output).
 */
export declare function parseAgyModelsOutput(stdout: string): AcpModelInfo[] | undefined;
export declare function listAgyModels(agyPath: string, env: NodeJS.ProcessEnv, exec?: ExecFn): Promise<{
    models: AcpModelInfo[];
    recognized: boolean;
}>;
