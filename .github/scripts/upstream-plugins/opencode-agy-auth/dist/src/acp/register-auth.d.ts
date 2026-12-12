import type { OpenCodeV2AuthMethod, OpenCodeV2PluginContext, OpenCodeV2Registration } from "./types";
import type { AgyProbe } from "./binary";
import type { AgyAuthMethod } from "./process";
export type AgyAcpStatus = {
    status: "checking";
} | {
    status: "missing";
    message: string;
} | {
    status: "failed";
    message: string;
} | {
    status: "needs_auth";
    message: string;
} | {
    status: "ready";
    version: string;
};
export interface AgyAcpAuthMethodRegistration {
    integrationID: string;
    method: OpenCodeV2AuthMethod;
}
export declare function normalizeAgyPath(agyPath?: string): string | undefined;
/**
 * Auth methods, mapped to agy's ACP `authMethods`. When `agyPath` is available,
 * Google login methods use native OpenCode v2 `type: "command"` (`agy acp --login`);
 * otherwise they fall back to `type: "external"` terminal instructions. The plugin
 * never touches agy's OAuth tokens. The API key is stored by OpenCode (method type `key`).
 */
export declare function buildAuthMethods(agyPath?: string): AgyAcpAuthMethodRegistration[];
export declare const AGY_ACP_AUTH_METHODS: AgyAcpAuthMethodRegistration[];
export declare function registerIntegration(ctx: OpenCodeV2PluginContext, getAgyPath?: () => string | undefined): Promise<OpenCodeV2Registration | undefined>;
export interface ResolvedAuth {
    /**
     * Non-secret identity of the active credential; changes on connection or key
     * switch. Holds a truncated SHA-256 of an API key, never the key itself.
     */
    identity: string;
    connection: unknown;
    method: AgyAuthMethod;
    apiKey?: string;
}
/** Reads the active OpenCode connection. No connection means agy's own Google login. */
export declare function resolveAuth(ctx: OpenCodeV2PluginContext): Promise<ResolvedAuth>;
export declare function statusFromProbe(probe: AgyProbe): AgyAcpStatus;
/** Mirrors a status into OpenCode's connection status (only `needs_auth` exists there). */
export declare function publishStatus(ctx: OpenCodeV2PluginContext, status: AgyAcpStatus): Promise<void>;
