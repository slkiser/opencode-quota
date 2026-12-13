import type { BridgeToolDef } from "./mcp-bridge";
/** Longest signature rendered for one tool, in characters. */
export declare const SIGNATURE_MAX_CHARS = 300;
/**
 * Compact call signature for an OpenCode tool, such as
 * `compress(topic: string, content: [{startId: string, endId: string, summary: string}])`.
 * agy only shows the model a schemaless `call_mcp_tool`, so this is how it learns argument shapes.
 * Returns the bare name when the schema declares no properties.
 */
export declare function toolSignature(tool: BridgeToolDef): string;
