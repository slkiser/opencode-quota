// Native inputs share the existing provider image budget. Each video
// also has an independent limit in the upstream agent protocol.
import { MAX_CURSOR_IMAGE_INPUT_BYTES } from "./image-input.js";
export const HOST_INLINE_BYTES = MAX_CURSOR_IMAGE_INPUT_BYTES;
export const MAX_RUN_BYTES = 50_000_000;
export const MAX_INLINE_VIDEO_BYTES = 15 * 1024 * 1024;
export const USER_ATTACHMENTS = "cursorUserAttachments";
export function attachmentLimits() {
    return { maxRequestBytes: MAX_RUN_BYTES, maxAttachmentBytes: HOST_INLINE_BYTES, maxInlineVideoBytes: MAX_INLINE_VIDEO_BYTES };
}
