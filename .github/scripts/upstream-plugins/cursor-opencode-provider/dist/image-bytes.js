/** Only the bytes can establish a binary write's type. */
export function sniffImageMime(data) {
    const matches = (signature, offset = 0) => data.length >= offset + signature.length && signature.every((byte, index) => data[offset + index] === byte);
    if (matches([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
        return "image/png";
    if (matches([0xff, 0xd8, 0xff]))
        return "image/jpeg";
    if (matches([0x47, 0x49, 0x46, 0x38]) && (data[4] === 0x37 || data[4] === 0x39) && data[5] === 0x61)
        return "image/gif";
    if (matches([0x52, 0x49, 0x46, 0x46]) && matches([0x57, 0x45, 0x42, 0x50], 8))
        return "image/webp";
    return undefined;
}
