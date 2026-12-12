import type { LanguageModelV3Message, LanguageModelV3Prompt } from "@ai-sdk/provider";
import type { BridgeToolDef, ToolOutcome } from "./mcp-bridge";
import type { AcpContentBlock } from "./process";
export interface SessionRecord {
    agySessionId: string;
    fingerprint: string;
    /** Non-secret `method:identity` tag so side-call forks never cross credentials. */
    authKey?: string;
    messageHashes: string[];
    interrupted: boolean;
    /**
     * When `interrupted` is true, the non-system message hashes already submitted to agy
     * before interruption. Resuming requires these hashes to match a prefix of the new prompt
     * so edited/rewound interrupted turns fall back to `session/new` instead of keeping discarded history.
     */
    submittedHashes?: string[];
    pendingTurn?: boolean;
    /**
     * When `pendingTurn` is true, the number of leading entries in `messageHashes` already
     * delivered to agy (equals `messageHashes.length` when no trailing user steering was
     * deferred in memory). Legacy records without this field are not resumed across restarts.
     */
    deliveredCount?: number;
    updatedAt: number;
}
export declare class SessionStore {
    readonly filePath: string;
    private chain;
    constructor(filePath?: string);
    private load;
    private save;
    private serialize;
    get(id: string): Promise<SessionRecord | undefined>;
    set(id: string, r: SessionRecord): Promise<void>;
    delete(id: string): Promise<void>;
}
export declare function hashMessage(m: LanguageModelV3Message): string;
export declare function fingerprintOf(system: string, tools: BridgeToolDef[], auth: {
    method: string;
    identity: string;
}, cwd?: string): string;
export declare function renderToolIndex(tools: BridgeToolDef[]): string;
export declare function renderCheckpoint(messages: LanguageModelV3Message[], maxBytes?: number): string;
export type SyncDecision = {
    kind: "fresh" | "catch-up" | "changed";
    blocks: AcpContentBlock[];
} | {
    kind: "continue";
    blocks: AcpContentBlock[];
    toolResults: Array<{
        toolCallId: string;
        outcome: ToolOutcome;
    }>;
};
export declare function trailingUserStartIndex(prompt: LanguageModelV3Prompt): number | undefined;
export declare function canResumeSession(record: SessionRecord | undefined, prompt: LanguageModelV3Prompt, fingerprint: string): boolean;
export declare function decideSync(record: SessionRecord | undefined, prompt: LanguageModelV3Prompt, fingerprint: string, maxBytes?: number, options?: {
    recoverPendingTurn?: boolean;
}): SyncDecision;
/**
 * Computes the delta prompt blocks to send after `session/fork` when `record`'s
 * stored messages are an exact prefix of `prompt` (ignoring system messages).
 * Returns `undefined` when forking would be unsafe or would leave nothing to send.
 */
export declare function decideForkDelta(record: SessionRecord | undefined, prompt: LanguageModelV3Prompt, maxBytes?: number): AcpContentBlock[] | undefined;
