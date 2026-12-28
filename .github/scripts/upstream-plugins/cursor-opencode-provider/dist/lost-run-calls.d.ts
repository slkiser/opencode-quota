/** A Run was lost while the host still ran these calls. */
export declare function rememberLostRunCalls(sessionKey: string, conversationId: string, calls: readonly string[]): void;
/**
 * The session moved to a conversation seeded from host history. Until its first
 * checkpoint only that seed holds the tool results, and an ordinary turn without
 * a checkpoint leaves them out, so a Run that fails before then is rebuilt again.
 */
export declare function noteConversationRebuilt(sessionKey: string, conversationId: string): void;
/**
 * Whether host history holds results the conversation lacks. `finished` holds
 * `sessionId:execId` of each result that was not interrupted. A record of
 * another conversation is dropped.
 */
export declare function lacksLostRunResults(sessionKey: string, conversationId: string | undefined, finished: ReadonlySet<string>, hasCheckpoint: boolean): boolean;
export declare function resetLostRunCallsForTests(): void;
