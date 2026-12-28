/** Byte-preserving agent.v1 attachment transport. No file or network I/O. */
import type { LanguageModelV3CallOptions } from "@ai-sdk/provider";
import { MAX_INLINE_VIDEO_BYTES } from "./attachment-limits.js";
export type NativeMediaOptions = {
    readonly originalImages?: boolean;
    readonly pdfModels?: readonly string[];
    readonly videoModels?: readonly string[];
    readonly videoFps?: number;
};
export type NativeAccess = {
    pdf: boolean;
    video: boolean;
};
export type NativeDocument = {
    data: Uint8Array;
    mimeType: "application/pdf";
    filename: string;
};
export type NativeVideo = {
    data: Uint8Array;
    mimeType: "video/mp4" | "video/webm";
    filename: string;
    fps?: number;
};
export { MAX_INLINE_VIDEO_BYTES };
export declare const MAX_INLINE_VIDEOS = 5;
export declare const VIDEO_OPTION = "cursorSelectedVideos";
export declare function modelMatches(patterns: readonly string[] | undefined, wireId: string): boolean;
/** Only explicitly enabled plugin instances intercept attachments. */
export declare function parseNativeMedia(value: unknown): NativeMediaOptions | undefined;
export declare function nativeAccess(options: NativeMediaOptions | undefined, wireId: string): NativeAccess;
/** Every local media rejection starts with this, so a later turn can recognize and drop the rejected request. */
export declare const MEDIA_REJECTION_PREFIX = "Cursor attachment rejected: ";
export declare function rejectMedia(message: string): never;
export declare function isPdf(data: Uint8Array): boolean;
/** Inspect the outer ISO BMFF box boundaries without decoding or transcoding any stream. */
export declare function isMp4(data: Uint8Array): boolean;
export declare function isPdfPart(value: unknown): boolean;
export declare function readPdfPart(value: unknown, limit: number): Uint8Array;
export declare function readVideoPart(file: Record<string, unknown>, limit: number, ceiling?: number): NativeVideo;
export type NativeSelection = {
    documents: NativeDocument[];
    videos: NativeVideo[];
    bytes: number;
};
/** Trailing user messages only. A tool continuation may also end in system notes. */
export declare function userBatchStart(prompt: readonly {
    role: string;
}[]): number;
/** Restore the original per-message order before retry identity, history or Run
 * construction. The generic OpenCode ai-sdk adapter discards user-part metadata.
 * Neither transport labels nor the JSON carrier belong in a Cursor prompt. */
export declare function restoreSelectedVideos(call: LanguageModelV3CallOptions, wireId: string, options: NativeMediaOptions | undefined): LanguageModelV3CallOptions;
/** Only this turn's user attachments. Tool outputs have their own exec owner;
 * earlier uploads belong to Cursor's checkpoint. Never resend them on a resume. */
export declare function nativeSelection(prompt: LanguageModelV3CallOptions["prompt"], access: NativeAccess, limits?: {
    maxRequestBytes: number;
    maxAttachmentBytes: number;
    maxInlineVideoBytes: number;
}, videoFps?: unknown): NativeSelection;
