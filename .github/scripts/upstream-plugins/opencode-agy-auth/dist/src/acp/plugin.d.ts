import type { OpenCodeV2Cleanup, OpenCodeV2PluginContext, OpenCodeV2PluginDefinition } from "./types";
/**
 * Plugin id. It stays `google-agy` (the id of earlier releases) so hosts that
 * already know this plugin see the same id after the upgrade.
 */
export declare const AGY_PLUGIN_ID = "google-agy";
/** OpenCode v2 setup: registers the google-agy-acp provider. */
export declare function setupAgyPlugin(ctx: OpenCodeV2PluginContext): Promise<OpenCodeV2Cleanup | void>;
export declare const agyPluginDefinition: OpenCodeV2PluginDefinition;
