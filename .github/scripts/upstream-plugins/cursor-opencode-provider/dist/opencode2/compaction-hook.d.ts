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
 * The provider settings OpenCode 2 sends with this model and variant
 * (upstream 2.4.2 `model-resolver.ts` `withVariant`: the variant's settings,
 * without `cache`, over the model's; `aisdk.ts` `requestSettings` drops the
 * provider's construction settings). Cursor's settings are flat, so a shallow
 * merge matches. `"default"` or an unknown variant leaves the model's alone.
 */
export declare function modelRequestSettings(model: {
    settings?: Record<string, unknown>;
    variants?: readonly {
        id: string;
        settings?: Record<string, unknown>;
    }[];
} | undefined, variantID: string | undefined): Record<string, unknown>;
/** Run the provider's compaction through its language model and read back the summary text. */
export declare function summarizeThroughModel(language: Pick<LanguageModelV3, "doStream">, callOptions: LanguageModelV3CallOptions): Promise<{
    summary: string;
}>;
