/** A Windows reader may still hold the file or directory open. */
export declare function isWindowsSharingError(error: unknown): boolean;
/** Replace `target` with `source`, waiting on Windows for its readers to close it. */
export declare function replaceFile(source: string, target: string): Promise<void>;
/** `replaceFile` for callers that cannot yield between their checks and the rename. */
export declare function replaceFileSync(source: string, target: string): void;
