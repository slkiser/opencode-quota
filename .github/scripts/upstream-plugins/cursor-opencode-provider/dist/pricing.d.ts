/**
 * Cursor model token pricing for OpenCode cost reporting.
 *
 * Rates come from Cursor's public docs (Cursor Models + Other Models tables).
 * Generated data lives in `pricing-data.ts`; regenerate with
 * `bun run generate:pricing`. Unknown / unpublished models get no `cost`.
 */
/** One context tier. OpenCode applies it when the prompt is larger than `size`. */
export type OpenCodeCostTier = {
    tier: {
        type: "context";
        size: number;
    };
    input: number;
    output: number;
    cache_read?: number;
    cache_write?: number;
};
/**
 * Classic OpenCode / models.dev cost shape used in provider config.
 * `context_over_200k` is only a 200k threshold. Any other threshold is `tiers`.
 * OpenCode 2.3.2 selects `tiers` by size. OpenCode 1.19.6 drops both fields
 * when it loads a provider model, so its model list shows the flat rate and
 * the step cost is carried by `totalNanoAiu`.
 */
export type OpenCodeModelCost = {
    input: number;
    output: number;
    cache_read?: number;
    cache_write?: number;
    context_over_200k?: OpenCodeModelCost;
    tiers?: ReadonlyArray<OpenCodeCostTier>;
};
/** OpenCode 2.0 `Model.Info.cost` entry (array of tiered rates). */
export type OpenCode2ModelCost = {
    tier?: {
        type: "context";
        size: number;
    };
    input: number;
    output: number;
    cache: {
        read: number;
        write: number;
    };
};
export type CursorPricingCoverage = {
    priced: string[];
    missing: string[];
};
/**
 * Explicit exceptions with no uniform token rate.
 */
export declare const CURSOR_UNPRICED_MODEL_IDS: string[];
export declare function validateOpenCodeModelCost(value: unknown, path?: string): {
    valid: boolean;
    errors: string[];
};
export declare function isOpenCodeModelCost(value: unknown): value is OpenCodeModelCost;
/** Strip synthetic context suffixes (`…-1m`, `…-500k`, `…-500k-2-fast`, …). */
export declare function wireModelIdForPricing(modelId: string): {
    baseId: string;
    longContextEntry: boolean;
};
/**
 * True when Fast is its own catalog entry: a published Fast rate, or a Fast
 * mode the docs name without a number. Catalog code splits those variants
 * into a `-fast` entry so they do not inherit the base rate.
 */
export declare function hasCursorFastPricing(modelId: string): boolean;
/**
 * The rate OpenCode charges once `promptTokens` of input (including cache)
 * are known. The largest context tier the prompt exceeds wins. A prompt
 * equal to the threshold stays on the lower rate, matching OpenCode 1.19.6
 * and 2.3.2 (`prompt > size`). `context_over_200k` is the 200k tier.
 */
export declare function costForPrompt(cost: OpenCodeModelCost, promptTokens: number): OpenCodeModelCost;
/**
 * Look up classic OpenCode cost for a catalog / wire model id.
 * Synthetic `-1m` entries retain both base and documented long-context rates.
 * Synthetic `-fast` entries are stored as their own keys.
 */
export declare function getCursorModelCost(modelId: string): OpenCodeModelCost | undefined;
export declare function applyCursorModelCost<T extends Record<string, unknown>>(modelId: string, entry: T): T & {
    cost?: OpenCodeModelCost;
};
/** Convert classic cost → OpenCode 2.0 `Model.Info.cost` array. */
export declare function toOpenCode2Costs(cost: OpenCodeModelCost | undefined): OpenCode2ModelCost[];
/**
 * Coverage helper for maintainer checks.
 * An explicit exception counts as covered without supplying a rate.
 */
export declare function checkCursorPricingCoverage(modelIds: string[]): CursorPricingCoverage;
