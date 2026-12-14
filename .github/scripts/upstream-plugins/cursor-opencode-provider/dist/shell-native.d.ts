type NativeShellExit = {
    status: "exited" | "timeout" | "killed";
    exit?: number;
    endedAt: number;
};
export type NativeShellView = {
    shellId: number;
    sessionKey: string;
    hostShellId: string;
    outputFile: string;
    command: string;
    workingDirectory: string;
    pid?: number;
    startedAt: number;
    recordPath: string;
    final?: NativeShellExit;
    /** `pid` was a process on this machine when the host handed the job over. */
    localPid?: boolean;
    /** Read back from a snapshot: the server that ran the job may be gone, and its exit event with it. */
    restored?: boolean;
    /** When this provider last found the job's process running. */
    seenAliveAt?: number;
    /** When a restarted provider first found the job gone with its server. */
    goneBy?: number;
};
/** Use the entire opaque handle, and stay within the Cursor uint32 wire field. */
export declare function nativeShellNumber(hostShellId: string, attempt?: number): number;
/** Reserve an id within the same namespace as classic terminal records. */
export declare function registerNativeBackgroundedShell(input: Omit<NativeShellView, "shellId" | "startedAt" | "recordPath" | "final" | "localPid" | "restored" | "seenAliveAt" | "goneBy"> & {
    terminalsRoot?: string;
    elapsedSeconds?: number;
}): NativeShellView | undefined;
/** Host lifecycle can finish before the returned background handle is captured. */
export declare function recordNativeShellExit(id: string, status: unknown, exit: unknown): void;
export declare function nativeShellView(recordPath: string): NativeShellView | undefined;
export declare function restoreNativeShellView(view: NativeShellView): void;
/** Only the recording session can refresh its exact path. Host events own final status. */
export declare function refreshNativeTerminalIfMapped(recordPath: string, sessionKey?: string): "owned" | "foreign" | undefined;
export declare function resetNativeShellViews(): void;
export {};
