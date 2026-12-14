/**
 * OpenCode 2 compaction through the session `compaction` hook.
 *
 * Setting `event.result` makes OpenCode skip its own model request and its
 * summary-template check (`fromHook`, upstream core `session/compaction.ts`).
 * The hook therefore asks this provider's own language model for Cursor's
 * summary (`summarize_action`) and hands the text back. The hook must never
 * throw: OpenCode registers promise hooks with `Effect.promise`, so a rejection
 * is a defect that crashes the step instead of failing the compaction. A
 * declined or failed hook instead marks the request, and the host's model call
 * that follows fails at once (see `compactionStream`).
 */
import type { LanguageModelV3, LanguageModelV3CallOptions, LanguageModelV3Prompt } from "@ai-sdk/provider";
/**
 * The hook's system parts and transcript (`@opencode/ai` messages) as an AI SDK
 * prompt, the shape the provider's Runs read. Text, reasoning, tool calls and
 * tool results carry over (tool results keep their `providerMetadata`, so a
 * recorded failure stays a failure). Media is not imported.
 */
export declare function hookPrompt(system: readonly unknown[] | undefined, messages: readonly unknown[] | undefined): LanguageModelV3Prompt;
/**
 * A background precompute summarizes only `messages.slice(0, anchor)`, where
 * the anchor is the latest assistant message with a measured prompt from this
 * provider (upstream core `session/compaction.ts`, `precompute`); a foreground
 * compaction summarizes them all. So the call is background exactly when that
 * message is missing from the hook's transcript. `undefined` when the session
 * context has no such message (nothing to tell them apart by).
 */
export declare function isBackgroundCompaction(hookMessages: readonly unknown[] | undefined, sessionMessages: readonly unknown[] | undefined, providerID: string): boolean | undefined;
/**
 * Provider, model and variant settings in the order OpenCode applies them
 * (upstream 2.5.1 `model.ts` catalog merge, `model-resolver.ts` `withVariant`
 * without the variant's `cache`, and `prepare`). Credentials are dropped: the
 * plugin's SDK resolves the login for every Run.
 */
export declare function compactionModelSettings(provider: Record<string, unknown> | undefined, model: Record<string, unknown> | undefined, variant: Record<string, unknown> | undefined): Record<string, unknown>;
/** The request options OpenCode's AI SDK route sends for these settings. */
export declare function modelRequestSettings(settings: Record<string, unknown>): Record<string, unknown>;
/** Run the provider's compaction through its language model and read back the summary text. */
export declare function summarizeThroughModel(language: Pick<LanguageModelV3, "doStream">, callOptions: LanguageModelV3CallOptions): Promise<{
    summary: string;
}>;
