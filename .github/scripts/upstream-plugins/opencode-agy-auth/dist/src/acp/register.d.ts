import type { OpenCodeV2PluginContext, PluginClient } from "./types";
import { createAgyPluginInstaller } from "./agy-plugin";
import { listAgyModels, probeAgy } from "./binary";
import { type AgyAcpDeps } from "./language-model";
import { type AgyAcpStatus } from "./register-auth";
export type { AgyAcpStatus } from "./register-auth";
export type AgyAcpRegisterOverrides = Partial<AgyAcpDeps> & {
    probe?: typeof probeAgy;
    installer?: () => Promise<void>;
    /** Model discovery via `agy models` (tests). */
    listModels?: typeof listAgyModels;
    /** Upper bound for how long setup waits for the first model discovery (tests). */
    modelsStartupWaitMs?: number;
    /** Extra options for the default agy plugin installer (tests). */
    installerOptions?: Omit<Parameters<typeof createAgyPluginInstaller>[0], "agyPath" | "notify">;
    /** Toast channel; defaults to `ctx.client` when the host provides one. */
    client?: PluginClient;
};
export interface AgyAcpRegistration {
    dispose(): Promise<void>;
    /** Settles once the registration-time binary probe has finished. */
    ready: Promise<void>;
    /** Settles after the first `agy models` discovery attempt. */
    modelsReady: Promise<void>;
    status(): AgyAcpStatus;
    deps: AgyAcpDeps;
}
/**
 * Registers the google-agy-acp provider with OpenCode v2: catalog entries,
 * auth integration, the AI SDK hook that supplies AgyAcpLanguageModel, and the
 * session hooks. The binary probe runs here and on credential switch only; the
 * agy plugin install runs lazily on the first turn.
 */
export declare function registerAgyAcpProvider(ctx: OpenCodeV2PluginContext, overrides?: AgyAcpRegisterOverrides): Promise<AgyAcpRegistration>;
