import { type ExecFn } from "./binary";
/** Bump whenever any file under agy-plugin/ changes (must equal plugin.json version). */
export declare const AGY_PLUGIN_VERSION = "1.2.0";
export declare const AGY_PLUGIN_NOTICE = "google-agy-acp installed the agy plugin \"opencode-bridge\" into agy's global plugins (~/.gemini/config/plugins/) so agy can call OpenCode tools. Remove it with: agy plugin uninstall opencode-bridge";
export interface AgyPluginStamp {
    version: string;
    nodePath: string;
    dir: string;
    installedAt: number;
    /** Extra env for the bridge process (BUN_BE_BUN under compiled OpenCode). */
    launchEnv?: Record<string, string>;
}
/**
 * Compiled OpenCode is a bun binary: running it with a script path starts
 * OpenCode itself unless BUN_BE_BUN=1 makes it behave as plain bun.
 */
export declare function bridgeLaunchEnv(versions?: {
    bun?: string;
}): Record<string, string> | undefined;
export type AgyPluginStatus = "installed" | "updated" | "current";
export declare function parsePluginListState(stdout: string, name?: string): "enabled" | "disabled" | "missing";
export declare function agyPluginTemplateDir(): string;
export declare function materializeAgyPlugin(o: {
    templateDir: string;
    dataDir: string;
    nodePath: string;
    version: string;
    launchEnv?: Record<string, string>;
}): Promise<string>;
export declare function ensureAgyPlugin(o: {
    agyPath: string;
    templateDir?: string;
    dataDir?: string;
    nodePath?: string;
    launchEnv?: Record<string, string>;
    exec?: ExecFn;
}): Promise<{
    status: AgyPluginStatus;
    dir: string;
    version: string;
}>;
export declare function createAgyPluginInstaller(o: Parameters<typeof ensureAgyPlugin>[0] & {
    notify: (msg: string) => void;
}): () => Promise<void>;
