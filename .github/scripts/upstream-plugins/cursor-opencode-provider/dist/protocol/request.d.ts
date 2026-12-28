import type { OpencodeToolDef } from "./tools.js";
import type { CursorImageInput } from "../image-input.js";
import type { NativeSelection } from "../native-media.js";
export type SeedHistoryMessage = {
    role: "user" | "assistant";
    content: string;
};
export type RunRequestInput = {
    text: string;
    images?: CursorImageInput[];
    selection?: NativeSelection;
    modelId: string;
    conversationId: string;
    /** Stable parent group; unlike conversationId, this survives compaction/rebase. */
    conversationGroupId?: string;
    /**
     * Prior chat turns for a Run without a checkpoint, carried as earlier user
     * turns (see {@link seedHistoryParts}). Tool outputs, when required for
     * recovery, are represented as user-role OpenCode host observations rather
     * than assistant-authored prose.
     */
    history?: SeedHistoryMessage[];
    /**
     * Opaque ConversationStateStructure bytes from the last
     * conversation_checkpoint_update for this conversation_id. When set, echoed
     * as AgentRunRequest.conversation_state (CLI parity). When absent, an empty
     * seed state is sent and `history` travels as prepended earlier user turns.
     */
    conversationState?: Uint8Array;
    parameterValues?: Array<{
        id: string;
        value: string;
    }>;
    maxMode?: boolean;
    messageId?: string;
    tools?: OpencodeToolDef[];
    /** Pre-resolved descriptors (including config-backed MCP server identity). */
    toolDescriptors?: Array<Record<string, unknown>>;
    /** Prebuilt RequestContext (OpenCode-sourced). */
    requestContext?: Record<string, unknown>;
    /**
     * `resume` resumes the supplied checkpoint instead of submitting another user
     * turn; `summarize` asks Cursor to summarize the conversation in place
     * (`summarize_action`, Cursor CLI `/summarize`).
     */
    action?: "user" | "resume" | "summarize";
    /**
     * Cursor mode of this user turn (`UserMessage.mode`, an `agent.v1.AgentMode`
     * value). Cursor CLI sends its current mode on every user message.
     */
    mode?: number;
};
/**
 * Empty ConversationStateStructure for a Run without a checkpoint (turn 1,
 * import, rebase, reseed). After the first checkpoint arrives we stop
 * inventing state and echo the server's opaque structure instead (CLI behavior).
 *
 * Nothing goes in `root_prompt_messages_json` (#1). Neither Cursor client
 * writes it: Cursor checkpoints fill it with references to the conversation's
 * own rendered root prompt. A client-written entry stands in for that prompt,
 * so Cursor stops rendering RequestContext rules, skills and subagents — the
 * host system-instructions rule included. Verified live 2026-10-09
 * (claude-sonnet-5-5): two seeded history messages there gave checkpoint
 * categories `rules:0, subagents:0` and a reply that ignored the rule; the same
 * history in user messages kept both. History therefore travels as prepended
 * earlier user turns ({@link seedHistoryParts}).
 * `UserMessageAction.conversation_history` (#7), Cursor CLI's own import, is
 * ignored by Cursor's cloud for this client (live 2026-11-28).
 *
 * We deliberately do NOT use `AgentRunRequest.custom_system_prompt` (#8): that
 * field is the internal `--system-prompt` CLI override and the server rejects
 * it for normal accounts.
 */
export declare function buildSeedConversationState(): Uint8Array;
/**
 * Cursor keeps only the last 5 `prepend_user_messages` and drops older ones
 * without notice (agent harness `maxPrependedUserMessages ?? 5`; live
 * 2026-11-28: of 7 prepended notes only 3–7 reached the model).
 */
export declare const MAX_PREPENDED_HISTORY_PARTS = 5;
/**
 * Prior turns of a Run without a checkpoint, as at most
 * {@link MAX_PREPENDED_HISTORY_PARTS} earlier user turns
 * (`UserMessageAction.prepend_user_messages`). The live user message then
 * holds only the request. History in the live message is summarized together
 * with the request when it overflows the window, so the model loses the
 * request (#203); earlier turns are summarized while the request is kept
 * (live A/B 2026-11-28). Host system context is no history: it travels as the
 * system-instructions rule in RequestContext. Closing tags
 * inside a message are escaped so a message cannot end its own block early.
 * Parts split at message boundaries and are balanced by size.
 */
export declare function seedHistoryParts(history: readonly SeedHistoryMessage[] | undefined): string[];
/**
 * Build an AgentClientMessage{run_request} for a conversation turn.
 *
 * Live `user_message.text` is the current prompt only — same as Cursor CLI.
 * Cross-turn history is the last server checkpoint re-sent as conversation_state.
 */
export declare function buildRunRequest(input: RunRequestInput): Uint8Array;
/**
 * Build a heartbeat message.
 */
export declare function buildHeartbeat(): Uint8Array;
/**
 * ACM #5 `exec_client_control_message.heartbeat{id}`: Cursor CLI sends it every
 * 3 s for each exec it is still running, keyed by the exec message id. The CLI
 * leaves a zero id out, as proto3 does for a default scalar; protobufjs would
 * write it explicitly, so it is omitted here to send the CLI's exact bytes.
 */
export declare function buildExecHeartbeat(execId: number): Uint8Array;
/** Stops the live Run, as Cursor CLI does on a user Stop before it closes the stream. */
export declare function buildCancelAction(reason: string): Uint8Array;
