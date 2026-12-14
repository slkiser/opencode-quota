export declare function processAlive(pid: number): boolean;
/** True when `pid` now belongs to a process younger than `startedAt`, so the original one is gone. */
export declare function pidReusedSince(pid: number, startedAt: number): boolean;
