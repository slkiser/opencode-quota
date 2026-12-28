export type SupportedImageMime = "image/png" | "image/jpeg" | "image/gif" | "image/webp";
/** Only the bytes can establish a binary write's type. */
export declare function sniffImageMime(data: Uint8Array): SupportedImageMime | undefined;
