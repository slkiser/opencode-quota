export declare const MAX_RUNTIME_WRITE_BYTES: number;
export declare const MAX_RUNTIME_READ_BYTES: number;
export declare const RUNTIME_FILE_TTL_MS: number;
export declare const MAX_RUNTIME_SPILL_BYTES: number;
export declare const MAX_RUNTIME_SPILL_FILES = 128;
export type RuntimeLayout = {
    root: string;
    agentTools: string;
    terminals: string;
};
/** The one provider-owned layout, pinned by the RequestContext's project root. */
export declare function runtimeLayout(root: string, create?: boolean): RuntimeLayout;
export declare function runtimeRootFromContext(context: Record<string, unknown> | undefined): string | undefined;
/** Complete terminal metadata header. Latin-1 offsets match file byte offsets. */
export declare function readTerminalHeader(fd: number, size: number): string | undefined;
/**
 * A live supervisor rewrites its header every second. A running record that
 * has gone quiet and whose supervisor no longer exists (killed, crashed, or
 * lost to a reboot) is finalized as aborted; its group leader has already
 * stopped the command through the supervisor's lifeline. Also used by #150's
 * completion watcher.
 */
export declare function finalizeLostTerminal(target: string, now?: number): void;
export declare function maintainRuntimeFiles(layout: RuntimeLayout, now?: number): void;
/** A read of a host shell's terminal record, which `runtimeExecMessages` answers without the host. */
export declare function isTerminalRecordRead(message: Record<string, unknown>, context: Record<string, unknown> | undefined): boolean;
/** A write of Cursor's own spilled tool output, which `runtimeExecMessages` answers without the host. */
export declare function isSpillWrite(message: Record<string, unknown>, context: Record<string, unknown> | undefined): boolean;
/** Native internal filesystem requests never enter the host's workspace tools. */
export declare function runtimeExecMessages(message: Record<string, unknown>, context: Record<string, unknown> | undefined, allowTools: boolean, sessionKey?: string, readCompletion?: (record: string) => void): Promise<Uint8Array[] | undefined>;
/**
 * Age-based cleanup. A live supervisor rewrites its record every second, so a
 * terminal record or job untouched for the TTL is finished, was never
 * started, or was orphaned by a crash or reboot. Only deletions are budgeted:
 * young entries early in directory order cannot stall later cleanup.
 */
export declare function sweepRuntimeFiles(layout: RuntimeLayout, now?: number): void;
