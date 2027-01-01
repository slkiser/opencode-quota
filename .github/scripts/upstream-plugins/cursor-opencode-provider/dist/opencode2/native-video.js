import { randomUUID } from "node:crypto";
import { attachmentLimits, USER_ATTACHMENTS } from "../attachment-limits.js";
import { MAX_INLINE_VIDEOS, readVideoPart, rejectMedia, userBatchStart, VIDEO_OPTION } from "../native-media.js";
import { canForwardCursorImages, cursorModelReadsImages } from "../model-metadata.js";
import { CURSOR_PROVIDER_ID } from "../shared.js";
import { hostTailNote } from "../protocol/host-tail-note.js";
import { asRecord } from "../values.js";
/**
 * OpenCode can filter video and resize images before SDK conversion.
 * Carry inline originals in a request option, then verify and restore
 * them before extracting the prompt for Run.
 * Never put file data in text, config, request headers or a process-wide store.
 */
export function selectTurnVideos(event, model, limits = attachmentLimits(), video = true, pdf = false) {
    if (event.model.providerID !== CURSOR_PROVIDER_ID)
        return;
    const files = [];
    let remaining = limits.maxAttachmentBytes;
    let videos = 0;
    const start = userBatchStart(event.messages);
    const messages = event.messages.slice();
    let encodedImages = 0;
    let originalImage = false;
    let inlineBytes = 0;
    for (const message of messages.slice(start)) {
        if (message.role !== "user" || !Array.isArray(message.content) || hostTailNote(message))
            continue;
        const sources = asRecord(asRecord(message.metadata)?.[USER_ATTACHMENTS])?.sources;
        if (Array.isArray(sources) && sources.some(source => {
            const mime = asRecord(source)?.mime;
            return typeof mime === "string" && mime.startsWith("image/");
        }))
            originalImage = true;
        for (const part of message.content) {
            if (part?.type !== "media")
                continue;
            const mime = part.media?.mediaType;
            if (typeof mime !== "string" || !/^(?:image\/|video\/|application\/pdf$)/.test(mime))
                continue;
            if (mime.startsWith("video/") && !video)
                rejectMedia("Video input is unavailable on the selected Cursor model.");
            if (mime === "application/pdf" && !pdf)
                rejectMedia("PDF input is unavailable on this model.");
            const source = part.media.source;
            const size = source?.type === "base64" && typeof source.data === "string"
                ? Buffer.byteLength(source.data, "base64")
                : source?.type === "bytes" && source.data instanceof Uint8Array ? source.data.byteLength : undefined;
            if (size === undefined)
                continue;
            // Reserve the whole batch, including small images handled by the host.
            inlineBytes += size;
            if (inlineBytes > limits.maxAttachmentBytes) {
                rejectMedia(`Current attachments exceed the shared limit of ${limits.maxAttachmentBytes} bytes.`);
            }
            if (mime.startsWith("image/"))
                encodedImages += Math.ceil(size / 3) * 4;
        }
    }
    // OpenCode may drop media for models not yet advertised as image-capable.
    const carryImages = canForwardCursorImages(model) &&
        (originalImage || encodedImages > 25 * 1024 * 1024 || !cursorModelReadsImages(model));
    for (let i = start; i < messages.length; i++) {
        const message = messages[i];
        if (message?.role !== "user" || !Array.isArray(message.content) || hostTailNote(message))
            continue;
        const content = message.content.map((part) => {
            const item = asRecord(part);
            if (item?.type !== "media")
                return part;
            const asset = asRecord(item.media);
            const mediaType = asset?.mediaType;
            if (typeof mediaType !== "string")
                return part;
            const isVideo = mediaType.startsWith("video/");
            const isPdf = mediaType === "application/pdf" && pdf;
            if (!isPdf && (isVideo ? !video : !carryImages || !mediaType.startsWith("image/")))
                return part;
            const source = asRecord(asset?.source);
            if (source?.type !== "bytes" && source?.type !== "base64")
                rejectMedia("Cursor requires inline file data");
            if (isVideo && ++videos > MAX_INLINE_VIDEOS)
                rejectMedia("Too many inline videos in one Cursor turn");
            const size = typeof source.data === "string" ? Buffer.byteLength(source.data, "base64")
                : source.data instanceof Uint8Array ? source.data.byteLength : 0;
            const kind = isVideo ? "video" : isPdf ? "pdf" : "image";
            const max = isVideo ? Math.min(remaining, limits.maxInlineVideoBytes) : remaining;
            if (!size || size > max)
                rejectMedia(`Attachment is ${size} bytes; ${max} bytes available for this ${kind}.`);
            const file = isVideo ? readVideoPart({ mediaType, filename: item.filename, data: source.data }, remaining, limits.maxInlineVideoBytes) : undefined;
            remaining -= size;
            const slot = `[cursor-${kind}:${randomUUID()}]`;
            const data = typeof source.data === "string" ? source.data : Buffer.from(source.data).toString("base64");
            const filename = file?.filename ?? (typeof item.filename === "string" ? item.filename : "attachment");
            files.push({ slot, mediaType, filename, data });
            return { type: "text", text: slot };
        });
        messages[i] = { ...message, content };
    }
    if (!files.length)
        return;
    event.messages = messages;
    event.options = { ...event.options, [VIDEO_OPTION]: { model, files } };
}
