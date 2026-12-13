export type AgyDebugLog = (event: string, detail?: string) => void;
/** Env switch for the opt-in agy ACP debug log. */
export declare const AGY_ACP_DEBUG_ENV = "AGY_ACP_DEBUG";
/** Optional override for the debug log path. */
export declare const AGY_ACP_DEBUG_FILE_ENV = "AGY_ACP_DEBUG_FILE";
/**
 * Returns a logger that appends timestamped lines to a private file when
 * AGY_ACP_DEBUG=1, or undefined when debugging is off. The logger redacts the
 * given secrets and never throws.
 */
export declare function createAgyDebugLog(env?: NodeJS.ProcessEnv, secrets?: (string | undefined)[]): AgyDebugLog | undefined;
