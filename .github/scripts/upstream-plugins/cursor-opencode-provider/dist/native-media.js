import { CursorProtocolError, hostFacingError } from "./errors.js";
import { attachmentLimits, MAX_INLINE_VIDEO_BYTES } from "./attachment-limits.js";
import { hostTailNote } from "./protocol/host-tail-note.js";
import { canForwardCursorImages } from "./model-metadata.js";
import { asRecord, stringOrEmpty } from "./values.js";
export { MAX_INLINE_VIDEO_BYTES };
export const MAX_INLINE_VIDEOS = 5;
export const VIDEO_OPTION = "cursorSelectedVideos";
const MEDIA_SLOT = /^\[cursor-(video|image|pdf):[0-9a-f-]{36}\]$/;
/** An exact wire id, or a non-empty prefix followed by one trailing `*`. */
const MODEL_PATTERN = /^[a-zA-Z0-9_.-]+\*?$/;
export function modelMatches(patterns, wireId) {
    return !!wireId && patterns?.some(pattern => pattern.endsWith("*")
        ? wireId.startsWith(pattern.slice(0, -1))
        : pattern === wireId) === true;
}
/** Only explicitly enabled plugin instances intercept attachments. */
export function parseNativeMedia(value) {
    const options = asRecord(value);
    if (!options)
        return;
    const ids = (v) => Array.isArray(v)
        ? v.filter((id) => typeof id === "string" && MODEL_PATTERN.test(id)) : [];
    const pdfModels = ids(options.pdfModels);
    const videoModels = ids(options.videoModels);
    const originalImages = options.originalImages === true;
    if (!originalImages && !pdfModels.length && !videoModels.length)
        return;
    return { originalImages, pdfModels, videoModels,
        ...(options.videoFps === undefined ? {} : { videoFps: typeof options.videoFps === "number" ? options.videoFps : NaN }) };
}
export function nativeAccess(options, wireId) {
    const pdf = modelMatches(options?.pdfModels, wireId);
    return {
        pdf,
        video: modelMatches(options?.videoModels, wireId),
    };
}
/** Every local media rejection starts with this, so a later turn can recognize and drop the rejected request. */
export const MEDIA_REJECTION_PREFIX = "Cursor attachment rejected: ";
export function rejectMedia(message) {
    // Run setup preserves host-shaped failures. Keep the same visible marker
    // as the context hook so the next prompt can identify a failed upload.
    throw hostFacingError(new CursorProtocolError(MEDIA_REJECTION_PREFIX + message, {
        code: "invalid_argument", retryable: false,
    }));
}
const unsupported = rejectMedia;
function nameOf(file, extension, number) {
    const base = stringOrEmpty(file.filename ?? file.name).split(/[\\/]/).at(-1) || "";
    const stem = base.replace(/\.[^.]*$/, "").replace(/[^\p{L}\p{N}._ -]/gu, "_").trim().slice(0, 72);
    const unsafe = /^[. ]*$/.test(stem) || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(stem);
    return `${unsafe ? `attachment-${number}` : stem}.${extension}`;
}
// Accept only bytes supplied by the host. In particular, a model-supplied URL or
// path must never cause this adapter to read a resource on its own.
function inlineBytes(source, mime, remaining) {
    if (source instanceof Uint8Array) {
        if (!source.length || source.length > remaining)
            return unsupported("Empty or oversized Cursor attachment");
        return source;
    }
    const uri = source instanceof URL && source.protocol === "data:" ? source.href : source;
    if (typeof uri !== "string")
        return unsupported("Cursor requires inline attachment bytes");
    const prefix = `data:${mime};base64,`;
    const data = uri.startsWith(prefix) ? uri.slice(prefix.length) : uri;
    if (!data.length || data.length > 4 * Math.ceil(remaining / 3) || /[^A-Za-z0-9+/=]/.test(data)) {
        return unsupported("Invalid or oversized Cursor attachment; only inline bytes are supported");
    }
    const bytes = Buffer.from(data, "base64");
    if (!bytes.length || bytes.length > remaining || bytes.toString("base64") !== data) {
        return unsupported("Invalid or oversized Cursor attachment");
    }
    return bytes;
}
export function isPdf(data) {
    return data.length >= 5 && Buffer.from(data.buffer, data.byteOffset, 5).toString("latin1") === "%PDF-";
}
/** Inspect the outer ISO BMFF box boundaries without decoding or transcoding any stream. */
export function isMp4(data) {
    if (data.length < 32)
        return false;
    const bytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    let movie = false;
    let payload = false;
    let offset = 0;
    for (let count = 0; offset < bytes.length; count++) {
        if (count >= 65536 || offset + 8 > bytes.length)
            return false;
        const type = bytes.toString("latin1", offset + 4, offset + 8);
        let size = bytes.readUInt32BE(offset);
        let header = 8;
        if (size === 1) {
            if (offset + 16 > bytes.length)
                return false;
            header = 16;
            size = Number(bytes.readBigUInt64BE(offset + 8));
        }
        else if (size === 0)
            size = bytes.length - offset;
        if (size < header || size > bytes.length - offset)
            return false;
        if (offset === 0 && (type !== "ftyp" || size < header + 8))
            return false;
        if (type === "moov" && size > header)
            movie = true;
        if (type === "mdat" && size > header)
            payload = true;
        offset += size;
    }
    return movie && payload;
}
export function isPdfPart(value) {
    const part = asRecord(value);
    return !!part && (part.type === "file" || part.type === "file-data" || part.type === "media")
        && (part.mediaType ?? part.mime) === "application/pdf";
}
export function readPdfPart(value, limit) {
    const part = asRecord(value);
    if (!part || !isPdfPart(part))
        return unsupported("Expected a PDF attachment");
    const data = inlineBytes(part.data ?? part.uri ?? part.url, "application/pdf", limit);
    if (!isPdf(data))
        return unsupported("Invalid PDF header");
    return data;
}
export function readVideoPart(file, limit, ceiling = MAX_INLINE_VIDEO_BYTES) {
    const mimeType = file.mediaType;
    if (mimeType !== "video/mp4" && mimeType !== "video/webm")
        return unsupported("Only inline MP4 and WebM are supported");
    const data = inlineBytes(file.data, mimeType, Math.min(MAX_INLINE_VIDEO_BYTES, ceiling, limit));
    const head = Buffer.from(data.buffer, data.byteOffset, Math.min(4096, data.length));
    if (mimeType === "video/mp4" ? !isMp4(data) : head.length < 8 || head.readUInt32BE(0) !== 0x1a45dfa3 || !head.includes("webm")) {
        return unsupported("Video container does not match the declared format");
    }
    return { data, mimeType, filename: nameOf(file, mimeType === "video/mp4" ? "mp4" : "webm", 1) };
}
/** Trailing user messages only. A tool continuation may also end in system notes. */
export function userBatchStart(prompt) {
    let first = prompt.length;
    while (first && (prompt[first - 1]?.role === "user" || prompt[first - 1]?.role === "system"))
        first--;
    return first;
}
/** Restore the original per-message order before retry identity, history or Run
 * construction. The generic OpenCode ai-sdk adapter discards user-part metadata.
 * Neither transport labels nor the JSON carrier belong in a Cursor prompt. */
export function restoreSelectedVideos(call, wireId, options) {
    const cursor = call.providerOptions?.cursor;
    if (!cursor || cursor[VIDEO_OPTION] === undefined) {
        if (options && call.prompt.slice(userBatchStart(call.prompt)).some(message => message.role === "user" && message.content.some(part => part.type === "text" && MEDIA_SLOT.test(part.text)))) {
            return unsupported("The host dropped the inline Cursor media data");
        }
        return call;
    }
    const { [VIDEO_OPTION]: value, ...rest } = cursor;
    const input = asRecord(value);
    const files = input?.files;
    if (!options || input?.model !== wireId || !Array.isArray(files) || !files.length) {
        return unsupported("Media selection does not belong to this Cursor request");
    }
    let next = 0;
    let videos = 0;
    const access = nativeAccess(options, wireId);
    const first = userBatchStart(call.prompt);
    const prompt = call.prompt.map((message, i) => {
        if (i < first || message.role !== "user" || hostTailNote(message))
            return message;
        const content = message.content.map(part => {
            if (part.type !== "text" || !MEDIA_SLOT.test(part.text))
                return part;
            const file = asRecord(files[next++]);
            const mime = file?.mediaType;
            const allowed = part.text.startsWith("[cursor-video:")
                ? access.video && ++videos <= MAX_INLINE_VIDEOS && (mime === "video/mp4" || mime === "video/webm")
                : part.text.startsWith("[cursor-pdf:") ? access.pdf && mime === "application/pdf"
                    : canForwardCursorImages(wireId) && typeof mime === "string" && /^image\/(png|jpeg|webp|gif)$/.test(mime);
            if (!file || file.slot !== part.text || typeof file.data !== "string" || typeof file.filename !== "string"
                || !allowed || typeof mime !== "string") {
                return unsupported("The host changed the inline Cursor media selection");
            }
            return { type: "file", filename: file.filename, mediaType: mime, data: file.data };
        });
        return { ...message, content };
    });
    if (next !== files.length)
        return unsupported("Missing inline Cursor media part");
    return { ...call, prompt, providerOptions: { ...call.providerOptions, cursor: rest } };
}
/** Only this turn's user attachments. Tool outputs have their own exec owner;
 * earlier uploads belong to Cursor's checkpoint. Never resend them on a resume. */
export function nativeSelection(prompt, access, limits = attachmentLimits(), videoFps) {
    const result = { documents: [], videos: [], bytes: 0 };
    for (const message of prompt.slice(userBatchStart(prompt))) {
        if (message.role !== "user" || hostTailNote(message))
            continue;
        for (const part of message.content) {
            if (part.type !== "file")
                continue;
            if (isPdfPart(part)) {
                if (!access.pdf)
                    return unsupported("PDF transfer is not enabled for this Cursor model");
                if (result.documents.length >= 16)
                    return unsupported("Too many PDF attachments in one Cursor turn");
                const data = readPdfPart(part, limits.maxAttachmentBytes - result.bytes);
                result.documents.push({ data, mimeType: "application/pdf", filename: nameOf(part, "pdf", result.documents.length + 1) });
                result.bytes += data.length;
            }
            else if (part.mediaType.startsWith("video/")) {
                if (!access.video)
                    return unsupported("Inline video is not enabled for this Cursor model");
                if (result.videos.length >= MAX_INLINE_VIDEOS)
                    return unsupported("Too many inline videos in one Cursor turn");
                const video = readVideoPart({ ...part }, limits.maxAttachmentBytes - result.bytes, limits.maxInlineVideoBytes);
                if (videoFps !== undefined) {
                    if (typeof videoFps !== "number" || !Number.isFinite(videoFps) || videoFps < 0.25 || videoFps > 20) {
                        return unsupported("videoFps must be a number between 0.25 and 20.");
                    }
                    video.fps = videoFps;
                }
                result.videos.push(video);
                result.bytes += video.data.length;
            }
        }
    }
    return result;
}
