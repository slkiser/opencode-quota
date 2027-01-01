import { imageContentHash } from "../image-input.js";
import { isBlobIdHash } from "./blob-store.js";
import { readAllFieldsStrict } from "./struct.js";
const fields = (data) => data && readAllFieldsStrict(data);
function bytes(data, id) {
    const matches = fields(data)?.filter(p => p.fn === id);
    return matches?.length === 1 ? matches[0]?.bytes : undefined;
}
/** Verify the encoded AgentClientMessage, before compression. Keep only
 * digests during this Run. A receipt must preserve order and multiplicity. */
export function encodedVideoHashes(request, expected) {
    let current = request;
    for (const id of [1, 2, 1, 1, 3])
        current = bytes(current, id);
    const clips = fields(current)?.filter(p => p.fn === 23) ?? [];
    if (clips.length !== expected.length)
        return [];
    const hashes = [];
    for (const [i, clip] of clips.entries()) {
        const parts = fields(clip.bytes);
        const data = parts?.find(p => p.fn === 8)?.bytes;
        const fps = parts?.find(p => p.fn === 4)?.fixed32;
        const file = expected[i];
        if (!data || !Buffer.from(data.buffer, data.byteOffset, data.byteLength).equals(file.data)
            || (fps ? Buffer.from(fps).readFloatLE() : undefined) !==
                (file.fps === undefined ? undefined : Math.fround(file.fps)))
            return [];
        hashes.push(imageContentHash(data));
    }
    return hashes;
}
/** Follow only the most recent top-level turn of the returned checkpoint.
 * A matching byte string elsewhere in the blob store proves nothing. */
export function videoReceipt(checkpoint, runId, expected, resolve) {
    // Match the KV channel's content-as-id convention. Never treat a missing
    // binary hash as if it were the payload itself.
    const lookup = (id) => id?.length ? resolve(id) ?? (isBlobIdHash(id) ? undefined : id) : undefined;
    const ref = fields(checkpoint)?.filter(p => p.fn === 8).at(-1)?.bytes;
    const user = lookup(bytes(bytes(lookup(ref), 1), 1));
    const message = bytes(user, 2);
    if (!message || !runId || Buffer.from(message).toString() !== runId)
        return false;
    const clips = fields(bytes(user, 3))?.filter(p => p.fn === 23) ?? [];
    return expected.length > 0 && clips.length === expected.length && clips.every((clip, i) => {
        const parts = fields(clip.bytes);
        if (!parts || parts.some(p => p.fn === 12 && p.varint !== 0n))
            return false;
        // Cursor CLI selected_context_pb.js: SelectedVideo.data_or_blob_id
        // also includes signed_url (#11) and prompt_upload_ref (#13). An
        // ambiguous oneof cannot establish which bytes reached this turn.
        const refs = parts.filter(p => [1, 8, 9, 11, 13].includes(p.fn));
        const ref = refs[0];
        if (refs.length !== 1 || !ref?.bytes)
            return false;
        let data;
        if (ref.fn === 8)
            data = ref.bytes;
        if (ref.fn === 1)
            data = lookup(ref.bytes);
        if (ref.fn === 9) {
            const id = bytes(ref.bytes, 1);
            if (!id?.length)
                return false;
            const stored = resolve(id);
            const payloads = fields(ref.bytes)?.filter(p => p.fn === 2);
            if (!payloads || payloads.length > 1 || (payloads.length && !payloads[0]?.bytes))
                return false;
            const inline = payloads[0]?.bytes;
            if (stored && inline && !Buffer.from(stored).equals(inline))
                return false;
            data = inline ?? stored;
        }
        return !!data && imageContentHash(data) === expected[i];
    });
}
