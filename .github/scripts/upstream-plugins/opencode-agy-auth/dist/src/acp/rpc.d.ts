import type { Readable, Writable } from "node:stream";
export declare class JsonRpcError extends Error {
    code: number;
    data?: unknown;
    constructor(code: number, message: string, data?: unknown);
}
export interface RequestOptions {
    timeoutMs?: number;
    signal?: AbortSignal;
}
/** Minimal JSON-RPC 2.0 connection over newline-delimited JSON streams. */
export declare class JsonRpcConnection {
    private readonly output;
    private readonly trace?;
    readonly closed: Promise<Error | undefined>;
    private nextId;
    private closedState;
    private buffer;
    private readonly pending;
    private readonly notificationHandlers;
    private readonly requestHandlers;
    private resolveClosed;
    constructor(input: Readable, output: Writable, trace?: ((direction: "out" | "in", line: string) => void) | undefined);
    get isClosed(): boolean;
    request<T>(method: string, params: unknown, opts?: RequestOptions): Promise<T>;
    notify(method: string, params: unknown): void;
    onNotification(method: string, handler: (params: any) => void): () => void;
    onRequest(method: string, handler: (params: any) => unknown | Promise<unknown>): void;
    close(reason?: Error): void;
    private write;
    private onData;
    private onLine;
    private dispatchNotification;
    private dispatchRequest;
    private dispatchResponse;
}
