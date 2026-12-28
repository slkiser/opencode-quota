import { type NativeMediaOptions } from "../native-media.js";
import { type ModelInfo } from "../models.js";
import { type OpenCode2ModelCost } from "../pricing.js";
import type { ConnectionInfo, ModelVariantInfo, ProviderEditor } from "./types.js";
/**
 * In-memory provider registration for the OpenCode 2.0 plugin — the replacement
 * for the classic plugin's `config` hook.
 *
 * Model naming, thinking suffixes, and long-context tiering are NOT reimplemented
 * here: we run the shared `modelsToConfig` and translate its output into the 2.0
 * `Model.Info` shape, so every surface exposes an identical model list.
 */
/** Integration id owning Cursor credentials. Matches the provider id. */
export declare const CURSOR_INTEGRATION_ID = "cursor";
/** The published package, which the host installs from the registry. */
export declare const CURSOR_AISDK_REGISTRY_PACKAGE = "aisdk:cursor-opencode-provider";
/**
 * The AI SDK package published in the provider inventory.
 *
 * `aisdk:` selects OpenCode 2.x's AI SDK path, which surfaces the
 * `aisdk.hook("sdk")` / `("language")` extension points we supply the provider
 * through. When our `sdk` hook does not claim the event, the host's own loader
 * resolves this package instead: it imports an `aisdk:file://…` entry directly
 * and installs any other name from the registry into its cache.
 *
 * In priority order:
 * 1. `CURSOR_OPENCODE2_DEV_ENTRY`, an explicit entry file (e.g. `dist/index.js`).
 * 2. `CURSOR_OPENCODE2_USE_LOCAL_DIST=0` selects the published package.
 * 3. A verified local build's own `dist/index.js` (`verifiedLocalEntry`), so a
 *    fallback runs the same build as the plugin rather than the published one.
 * 4. The published package: registry installs, source runs, and missing or
 *    unverified local entries.
 */
export declare function resolveAiSdkPackageSpec(moduleUrl?: string, env?: Readonly<Record<string, string | undefined>>): string;
/** Resolved once per module copy, from the environment the host started with. */
export declare const CURSOR_AISDK_PACKAGE: string;
/**
 * Plain-object `Model.Info` equivalent used by `ctx.provider.transform`.
 */
export type CatalogModelInfo = {
    id: string;
    modelID: string;
    providerID: string;
    name: string;
    family?: string;
    capabilities: {
        tools: boolean;
        input: string[];
        output: string[];
    };
    limit: {
        context: number;
        output: number;
    };
    variants: ModelVariantInfo[];
    status: "active";
    enabled: true;
    time: {
        released: number;
    };
    cost: OpenCode2ModelCost[];
    settings?: Record<string, unknown>;
};
/** Map unambiguous short IDs to the existing visible labels. */
export declare function shortVariantAliases(variants: readonly ModelVariantInfo[], baseContext: number): Map<string, string>;
/** Translate one `modelsToConfig` entry into the 2.0 `Model.Info` shape. */
export declare function modelConfigEntryToInfo(id: string, entry: Record<string, any>): CatalogModelInfo;
/** Full model map for the in-memory provider inventory. */
export declare function modelsToCatalogModelMap(models: ModelInfo[], media?: NativeMediaOptions): Record<string, CatalogModelInfo>;
/**
 * Publish discovered Cursor models into the live provider inventory.
 *
 * Skip while empty (keeps the last successful inventory through a no-op
 * transform on first register), replace the definition with `editor.add`,
 * then `ctx.provider.reload()`.
 */
export declare function applyCursorProviderInventory(editor: ProviderEditor, models: ModelInfo[], sourceConnection?: ConnectionInfo, media?: NativeMediaOptions): ReadonlyMap<string, string>;
