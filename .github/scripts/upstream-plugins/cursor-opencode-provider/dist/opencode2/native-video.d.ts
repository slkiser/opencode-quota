import type { SessionContext } from "./types.js";
/**
 * OpenCode can filter video and resize images before SDK conversion.
 * Carry inline originals in a request option, then verify and restore
 * them before extracting the prompt for Run.
 * Never put file data in text, config, request headers or a process-wide store.
 */
export declare function selectTurnVideos(event: SessionContext, model: string, limits?: {
    maxRequestBytes: number;
    maxAttachmentBytes: number;
    maxInlineVideoBytes: number;
}, video?: boolean, pdf?: boolean): void;
