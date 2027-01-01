export declare const HOST_INLINE_BYTES: number;
export declare const MAX_RUN_BYTES = 50000000;
export declare const MAX_INLINE_VIDEO_BYTES: number;
export declare const USER_ATTACHMENTS = "cursorUserAttachments";
export declare function attachmentLimits(): {
    maxRequestBytes: number;
    maxAttachmentBytes: number;
    maxInlineVideoBytes: number;
};
