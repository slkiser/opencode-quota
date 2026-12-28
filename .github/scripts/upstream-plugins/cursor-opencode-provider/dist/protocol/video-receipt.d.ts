import type { NativeVideo } from "../native-media.js";
/** Verify the encoded AgentClientMessage, before compression. Keep only
 * digests during this Run. A receipt must preserve order and multiplicity. */
export declare function encodedVideoHashes(request: Uint8Array, expected: readonly NativeVideo[]): string[];
/** Follow only the most recent top-level turn of the returned checkpoint.
 * A matching byte string elsewhere in the blob store proves nothing. */
export declare function videoReceipt(checkpoint: Uint8Array | undefined, runId: string, expected: readonly string[], resolve: (id: Uint8Array) => Uint8Array | undefined): boolean;
