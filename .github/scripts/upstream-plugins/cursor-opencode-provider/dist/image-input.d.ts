export declare const MAX_CURSOR_IMAGE_INPUT_BYTES: number;
export type CursorImageInput = {
    data: Uint8Array;
    filename: string;
    mimeType: string;
};
export type CursorHistoryImageExtraction = {
    images: CursorImageInput[];
    hashes: string[];
    duplicateCount: number;
    /** Unreadable tool media or earlier images past the budget; this turn's attachments still fail loudly. */
    omittedCount?: number;
};
/** The hash a Run's history-image set keys an image by. */
export declare function imageContentHash(data: Uint8Array): string;
export declare function extractCursorUserImages(lastUser: Record<string, unknown> | undefined, signal?: AbortSignal, maxBytes?: number): Promise<CursorImageInput[]>;
export declare function extractCursorHistoryImages(prompt: readonly unknown[], options?: {
    seenHashes?: ReadonlySet<string>;
    signal?: AbortSignal;
    maxBytes?: number;
    filenameOffset?: number;
}): Promise<CursorHistoryImageExtraction>;
/**
 * Decode the images a host tool returned (its own `file-data` / `image-data`
 * parts, or the `file` parts OpenCode moves into the trailing
 * `Attached media from tool result:` message) for a held-Run exec result.
 * Non-image parts are skipped; a part that cannot be decoded is dropped so the
 * text result is still delivered.
 */
export declare function extractCursorToolResultImages(parts: readonly unknown[], options?: {
    signal?: AbortSignal;
    maxBytes?: number;
    maxImages?: number;
}): Promise<{
    images: CursorImageInput[];
    hashes: string[];
    omittedCount: number;
}>;
export declare function extractCursorPromptImages(prompt: readonly unknown[], lastUser: Record<string, unknown> | undefined, options?: {
    liveBatchStart?: number;
    seenHistoryHashes?: ReadonlySet<string>;
    signal?: AbortSignal;
    maxBytes?: number;
}): Promise<CursorHistoryImageExtraction>;
