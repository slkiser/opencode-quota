import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sniffImageMime } from "../image-bytes.js";
import { canForwardCursorImages } from "../model-metadata.js";
import { attachmentLimits, MAX_RUN_BYTES, USER_ATTACHMENTS } from "../attachment-limits.js";
import { isPdf, MEDIA_REJECTION_PREFIX, nativeAccess, rejectMedia, userBatchStart } from "../native-media.js";
import { CURSOR_PROVIDER_ID } from "../shared.js";
import { asRecord } from "../values.js";
// OpenCode 2.x packages/plugin/src/promise/session.ts (SessionPrompt) and
// packages/schema/src/prompt-input.ts (FileAttachment). Only an
// explicit user attachment is eligible, never a path parsed from prose, a
// file reference, a tool result, a URL supplied by a model or an old history item.
const types = new Map([
    [".png", "image/png"], [".jpg", "image/jpeg"], [".jpeg", "image/jpeg"],
    [".webp", "image/webp"], [".gif", "image/gif"], [".pdf", "application/pdf"],
    [".mp4", "video/mp4"], [".webm", "video/webm"],
]);
const supported = new Set(types.values());
function localPath(value) {
    return path.isAbsolute(value) && (process.platform !== "win32" || /^[A-Za-z]:[\\/]/.test(value))
        && !/^[\\/]{2}|[\x00-\x1f]/.test(value)
        && !value.slice(path.parse(value).root.length).includes(":");
}
function mimeOf(file) {
    const ext = path.extname(file).toLowerCase();
    if (/^\.(?:mp3|wav|aac|flac|ogg|oga|opus|m4a|aiff|wma|amr)$/.test(ext))
        return "audio/unknown";
    if (/^\.(?:mov|mkv|avi|m4v|mpg|mpeg|wmv|flv|3gp|m3u8|ogv)$/.test(ext))
        return "video/unknown";
    if (/^\.(?:avif|heif|heic|bmp|tif|tiff|ico|jxl)$/.test(ext))
        return "image/unknown";
    return types.get(ext);
}
/** Only explicit media goes through this check. Other files belong to the host. */
function mediaIssue(mime, wire, options) {
    if (mime.startsWith("audio/"))
        return "Standalone audio input is unavailable on this Cursor provider.";
    if (mime.startsWith("image/")) {
        if (!supported.has(mime) && mime !== "image/*")
            return "Only PNG, JPEG, WebP and GIF images are supported.";
        if (!canForwardCursorImages(wire))
            return "Image input is unavailable on the selected Cursor model.";
    }
    const access = nativeAccess(options, wire);
    if (mime === "application/pdf" && !access.pdf)
        return "Native PDF input is unavailable on the selected Cursor model.";
    if (mime.startsWith("video/")) {
        if (!supported.has(mime))
            return "Only inline MP4 and WebM are supported.";
        if (!access.video)
            return "Video input is unavailable on the selected Cursor model.";
    }
}
// Both the prompt and cursor_image_path must use the same order. Older
// descriptors have no position and were appended after all host media.
function mergeAttachments(host, extra, isMedia) {
    const merged = [];
    let offset = 0, next = 0;
    for (const part of host) {
        if (isMedia(part)) {
            while (next < extra.length && extra[next].before === offset)
                merged.push(extra[next++].value);
            offset++;
        }
        merged.push(part);
    }
    for (; next < extra.length; next++)
        merged.push(extra[next].value);
    return merged;
}
function sizeIssue(size, mime, remaining, limits) {
    const max = mime.startsWith("video/") ? Math.min(limits.maxInlineVideoBytes, remaining) : remaining;
    if (!Number.isSafeInteger(size) || size <= 0 || size > max) {
        return `Attachment is ${size} bytes; ${max} bytes available for ${mime}.`;
    }
}
function relativeResource(directory, file) {
    const relative = path.relative(directory, file);
    return path.isAbsolute(relative) || relative === ".." || relative.startsWith(`..${path.sep}`) ? undefined : relative;
}
async function stamp(file, directory) {
    const s = await lstat(file, { bigint: true });
    // Accept an alias of the Location itself (e.g. macOS /var). A different
    // resolution below that root would need a different permission resource.
    const rel = relativeResource(directory, file);
    const expected = rel === undefined ? path.resolve(file) : path.join(await realpath(directory), rel);
    if (!s.isFile() || path.relative(expected, await realpath(file)) !== "") {
        rejectMedia("Select a regular local file directly.");
    }
    return { size: Number(s.size), stamp: `${s.dev}:${s.ino}:${s.size}:${s.mtimeNs}:${s.ctimeNs}` };
}
// OpenCode 2.x packages/core/src/file-access.ts preserves POSIX filename
// bytes. Only Windows resources use forward slashes in place of separators.
function resource(file) {
    return process.platform === "win32" ? file.replaceAll("\\", "/") : file;
}
async function authorize(ctx, sessionID, agent, file) {
    if (!ctx.permission?.assert || !ctx.location || !localPath(file))
        rejectMedia("Cannot authorize the selected attachment.");
    const directory = ctx.location.directory;
    const rel = relativeResource(directory, file);
    const metadata = { filepath: file, source: "cursor-attachment" };
    if (rel === undefined)
        await ctx.permission.assert({ sessionID, agent, action: "external_directory",
            resources: [resource(path.join(path.dirname(file), "*"))], metadata });
    await ctx.permission.assert({ sessionID, agent, action: "read",
        resources: [resource(rel ?? file)], metadata });
    return directory;
}
export async function admitAttachments(ctx, event, options, resolve) {
    if (event.metadata)
        delete event.metadata[USER_ATTACHMENTS];
    const desktop = event.metadata?.attachments;
    const files = event.prompt.files ?? [];
    if (!files.length && !Array.isArray(desktop))
        return;
    const session = await ctx.session.get({ sessionID: event.sessionID });
    const selected = session.model;
    if (selected?.providerID !== CURSOR_PROVIDER_ID || session.id !== event.sessionID)
        return;
    const target = resolve(selected.id);
    if (!target)
        return;
    const choice = asRecord(event.metadata?.model);
    if (event.metadata?.model !== undefined &&
        (choice?.providerID !== selected.providerID || choice.modelID !== selected.id))
        return;
    const { wire, limits } = target;
    const sources = [];
    const keep = [];
    let remaining = limits.maxAttachmentBytes;
    // OpenCode renders exceptions in a prompt hook as HTTP 500. Retain only
    // the reason, never rejected bytes, and report it in the model context
    // hook where the client displays a normal message error.
    let rejection;
    const reserve = (size, mime) => {
        rejection ??= sizeIssue(size, mime, remaining, limits);
        if (rejection)
            return false;
        remaining -= size;
        return true;
    };
    const capturedPaths = new Set();
    const addPath = async (file, fromDesktop, before) => {
        const mime = mimeOf(file);
        if (!mime)
            return false;
        if (mime.startsWith("image/") && !options.originalImages)
            return false;
        if (!localPath(file)) {
            if (!fromDesktop)
                return false;
            rejection ??= "Select a regular local file directly.";
            return true;
        }
        rejection ??= mediaIssue(mime, wire, options);
        if (rejection)
            return true;
        if (!fromDesktop && capturedPaths.has(file))
            return true;
        const directory = await authorize(ctx, event.sessionID, session.agent, file);
        const info = await stamp(file, directory).catch(() => undefined);
        if (!info) {
            rejection = "Cannot access the selected attachment. Select a regular local file directly.";
            return true;
        }
        if (reserve(info.size, mime)) {
            if (fromDesktop)
                capturedPaths.add(file);
            sources.push({ path: file, name: path.basename(file), mime, ...info, before });
        }
        return true;
    };
    // An existing Desktop chat can omit the selection. Use the session
    // model only when no conflicting explicit choice was supplied.
    if (Array.isArray(desktop)) {
        const lines = new Set(event.prompt.text.split(/\r?\n/));
        let before = 0;
        for (const entry of desktop) {
            const ref = asRecord(entry);
            if (!ref || typeof ref.path !== "string" || ref.name !== path.basename(ref.path)
                || (ref.mentions !== undefined && (!Array.isArray(ref.mentions) || ref.mentions.length))
                || !lines.has(`Attached file: \`${ref.path}\``))
                continue;
            if (mimeOf(ref.path) && !await addPath(ref.path, true, before))
                before++;
        }
    }
    let before = 0;
    for (const input of files) {
        // OpenCode 2.x packages/tui/src/prompt/attachment.ts uses [Image 1].
        // Desktop (packages/desktop/crates/opencode-kit/src/prompt.rs,
        // attachment_inputs_with_mentions) labels pasted bytes @filename.
        // Only the URI supplies bytes. Leave @ path references to the host.
        const inline = input.uri.startsWith("data:");
        const label = asRecord(input.mention)?.text;
        if (!inline && input.mention && (typeof label !== "string" || label.startsWith("@"))) {
            keep.push(input);
            if (mimeOf(input.uri))
                before++;
            continue;
        }
        if (input.uri.startsWith("file:")) {
            const url = URL.parse(input.uri);
            if (url && !url.host && !url.hash && !url.search) {
                let file;
                try {
                    file = fileURLToPath(url);
                }
                catch {
                    if (!mimeOf(url.pathname)) {
                        keep.push(input);
                        continue;
                    }
                    rejection ??= "Invalid local attachment URI.";
                    continue;
                }
                if (await addPath(file, false, before))
                    continue;
                if (mimeOf(file))
                    before++;
            }
        }
        // Only an explicitly submitted data URL without a backing path needs
        // inline storage. Its single copy belongs to this user message. It is
        // never put in text, a config, a provider header or a global cache.
        if (inline) {
            const mime = /^data:([^;,]{1,48})[;,]/.exec(input.uri)?.[1]?.toLowerCase();
            if (mime?.startsWith("image/") && !options.originalImages) {
                keep.push(input);
                before++;
                continue;
            }
            if (mime)
                rejection ??= mediaIssue(mime, wire, options);
            if (rejection && mime && /^(?:image\/|audio\/|video\/|application\/pdf$)/.test(mime))
                continue;
            const prefix = /^data:([^;,]{1,48});base64,/.exec(input.uri);
            if (prefix && mime && supported.has(mime)) {
                const data = input.uri.slice(prefix[0].length);
                const size = Buffer.byteLength(data, "base64");
                if (!reserve(size, mime))
                    continue;
                if (Buffer.from(data, "base64").toString("base64") !== data) {
                    rejection = "Invalid inline attachment encoding.";
                    continue;
                }
                sources.push({ base64: data, size, mime, name: path.basename(input.name || "attachment"), before });
                continue;
            }
            if (mime && supported.has(mime))
                before++;
        }
        keep.push(input);
    }
    if (!sources.length && !rejection)
        return;
    if (keep.length !== files.length)
        event.prompt.files = keep;
    // A text-only steer into a running turn would lose the attachment.
    event.delivery = "queue";
    event.metadata = { ...event.metadata, [USER_ATTACHMENTS]: {
            session: event.sessionID, message: event.messageID, wire, ...(rejection ? { rejection } : { sources }),
        } };
}
async function readUserAttachment(ctx, event, source) {
    const size = source.size;
    if (typeof size !== "number" || !Number.isSafeInteger(size) || size <= 0 || size > MAX_RUN_BYTES) {
        rejectMedia("Invalid attachment size.");
    }
    if (typeof source.base64 === "string") {
        if (source.path !== undefined || source.base64.length !== 4 * Math.ceil(size / 3))
            rejectMedia("Invalid attachment length.");
        const bytes = Buffer.from(source.base64, "base64");
        if (bytes.length !== size || bytes.toString("base64") !== source.base64)
            rejectMedia("Invalid inline attachment encoding.");
        return bytes;
    }
    const file = source.path;
    if (typeof file !== "string" || !localPath(file) || !source.stamp)
        rejectMedia("Invalid attachment source.");
    const directory = await authorize(ctx, event.sessionID, event.agent, file);
    const changed = () => rejectMedia("The selected attachment changed. Attach it again.");
    if ((await stamp(file, directory).catch(changed)).stamp !== source.stamp)
        return changed();
    const h = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)).catch(changed);
    try {
        const s = await h.stat({ bigint: true });
        if (!s.isFile() || `${s.dev}:${s.ino}:${s.size}:${s.mtimeNs}:${s.ctimeNs}` !== source.stamp || Number(s.size) !== size)
            return changed();
        const buf = Buffer.alloc(size);
        for (let n = 0; n < size;) {
            const { bytesRead } = await h.read(buf, n, size - n, n);
            if (!bytesRead)
                return changed();
            n += bytesRead;
        }
        if ((await stamp(file, directory).catch(changed)).stamp !== source.stamp)
            return changed();
        return buf;
    }
    finally {
        await h.close();
    }
}
export async function includeAttachments(ctx, event, options, wire, limits = attachmentLimits()) {
    // A queued request may outlive its catalog entry or the plugin option.
    // Never send just its prompt text after admission removed its files.
    if (!event.messages.slice(userBatchStart(event.messages)).some(m => m.role === "user" && m.metadata?.[USER_ATTACHMENTS]))
        return;
    let remaining = limits.maxAttachmentBytes;
    await omitRejectedRequests(event, ctx.session.context);
    const messages = event.messages.slice();
    for (let i = userBatchStart(messages); i < messages.length; i++) {
        const m = messages[i];
        const input = asRecord(m.metadata?.[USER_ATTACHMENTS]);
        if (m.role !== "user" || !input || input.session !== event.sessionID || input.message !== m.id)
            continue;
        if (typeof input.rejection === "string")
            rejectMedia(input.rejection);
        if (!options || !wire)
            rejectMedia("Native attachment handling changed before delivery. Attach the files again.");
        if (input.wire !== wire || !Array.isArray(input.sources))
            rejectMedia("The selected model changed before delivery.");
        const content = Array.isArray(m.content) ? m.content.slice() : [{ type: "text", text: m.content }];
        const extra = [];
        for (const item of input.sources) {
            const source = asRecord(item);
            if (!source || typeof source.mime !== "string" || typeof source.size !== "number" || typeof source.name !== "string"
                || !supported.has(source.mime) || mediaIssue(source.mime, wire, options))
                rejectMedia("Invalid attachment description.");
            const { size, mime, name } = source;
            if (mime.startsWith("image/") && !options.originalImages)
                rejectMedia("Original images are no longer enabled.");
            const issue = sizeIssue(size, mime, remaining, limits);
            if (issue)
                rejectMedia(issue);
            remaining -= size;
            const bytes = await readUserAttachment(ctx, event, source);
            if (bytes.length !== size || (mime === "application/pdf" && !isPdf(bytes))
                || (mime.startsWith("image/") && sniffImageMime(bytes) !== mime))
                rejectMedia("Attachment does not match its declared format.");
            extra.push({ before: source.before,
                value: { type: "media", filename: name, media: { mediaType: mime, source: { type: "bytes", data: bytes } } } });
        }
        // Keep Desktop's original message intact in history. Replace only the
        // generated path line for verified inline clips in the outgoing prompt.
        const markers = new Set();
        for (const item of input.sources) {
            const source = asRecord(item);
            if (typeof source?.path === "string" && typeof source.mime === "string" && source.mime.startsWith("video/")) {
                markers.add("Attached file: `" + source.path + "`");
            }
        }
        const outgoing = markers.size ? content.map((part) => part?.type === "text" && typeof part.text === "string"
            ? { ...part, text: part.text.split(/(\r?\n)/).map((line) => markers.has(line) ? "[Original video attached inline]" : line).join("") }
            : part) : content;
        messages[i] = { ...m, content: mergeAttachments(outgoing, extra, part => part?.type === "media") };
    }
    event.messages = messages;
}
// Failed turns may have no assistant message in OpenCode's projected
// prompt. Only omit a proven local rejection before a newer user turn.
async function omitRejectedRequests(event, context) {
    if (!context)
        return;
    const users = event.messages.slice(userBatchStart(event.messages))
        .filter(m => m.role === "user" && typeof m.id === "string");
    if (users.length < 2)
        return;
    const candidates = new Set(users.slice(0, -1).filter(m => m.metadata?.[USER_ATTACHMENTS]).map(m => m.id));
    if (!candidates.size)
        return;
    const records = await context({ sessionID: event.sessionID }).catch(() => undefined);
    if (!records)
        return;
    const visible = new Set(users.map(m => m.id));
    const failed = new Set();
    let newerUser = false;
    let beforeFailure = false;
    for (let i = records.length - 1; i >= 0; i--) {
        const item = asRecord(records[i]);
        if (item?.type === "idle") {
            const error = asRecord(item.error);
            beforeFailure = newerUser && item.outcome === "failed" &&
                [item.error, error?.message, asRecord(error?.data)?.message, item.message]
                    .some(value => typeof value === "string" && value.includes(MEDIA_REJECTION_PREFIX));
        }
        if (item?.type !== "user" || typeof item.id !== "string" || !visible.has(item.id))
            continue;
        if (beforeFailure && candidates.has(item.id))
            failed.add(item.id);
        newerUser = true;
    }
    if (failed.size)
        event.messages = event.messages.filter(m => m.role !== "user" || !failed.has(m.id));
}
