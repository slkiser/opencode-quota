/**
 * Cursor model token pricing for OpenCode cost reporting.
 *
 * Rates come from Cursor's public docs (Cursor Models + Other Models tables).
 * Generated data lives in `pricing-data.ts`; regenerate with
 * `bun run generate:pricing`. Unknown / unpublished models get no `cost`.
 */
import { CURSOR_MODEL_COSTS, CURSOR_UNPRICED_MODEL_REASONS } from "./pricing-data.js";
/**
 * Explicit exceptions with no uniform token rate.
 */
export const CURSOR_UNPRICED_MODEL_IDS = Object.keys(CURSOR_UNPRICED_MODEL_REASONS);
function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
function isNonNegativeFiniteNumber(value) {
    return typeof value === "number" && Number.isFinite(value) && value >= 0;
}
function collectCostValidationErrors(value, path, errors) {
    if (!isRecord(value)) {
        errors.push(`${path} must be an object`);
        return;
    }
    if (!isNonNegativeFiniteNumber(value.input)) {
        errors.push(`${path}.input must be a non-negative finite number`);
    }
    if (!isNonNegativeFiniteNumber(value.output)) {
        errors.push(`${path}.output must be a non-negative finite number`);
    }
    if (value.cache_read !== undefined && !isNonNegativeFiniteNumber(value.cache_read)) {
        errors.push(`${path}.cache_read must be a non-negative finite number`);
    }
    if (value.cache_write !== undefined && !isNonNegativeFiniteNumber(value.cache_write)) {
        errors.push(`${path}.cache_write must be a non-negative finite number`);
    }
    if (value.context_over_200k !== undefined) {
        collectCostValidationErrors(value.context_over_200k, `${path}.context_over_200k`, errors);
    }
    if (value.tiers !== undefined) {
        if (!Array.isArray(value.tiers)) {
            errors.push(`${path}.tiers must be an array`);
        }
        else {
            value.tiers.forEach((tier, index) => {
                const tierPath = `${path}.tiers[${index}]`;
                if (!isRecord(tier)) {
                    errors.push(`${tierPath} must be an object`);
                    return;
                }
                collectCostValidationErrors(tier, tierPath, errors);
                const spec = tier.tier;
                if (!isRecord(spec) ||
                    spec.type !== "context" ||
                    !isNonNegativeFiniteNumber(spec.size) ||
                    !Number.isInteger(spec.size) ||
                    spec.size <= 0) {
                    errors.push(`${tierPath}.tier must be { type: "context", size: positive integer }`);
                }
            });
        }
    }
}
export function validateOpenCodeModelCost(value, path = "cost") {
    const errors = [];
    collectCostValidationErrors(value, path, errors);
    return { valid: errors.length === 0, errors };
}
export function isOpenCodeModelCost(value) {
    return validateOpenCodeModelCost(value).valid;
}
/** Strip synthetic context suffixes (`…-1m`, `…-500k`, `…-500k-2-fast`, …). */
export function wireModelIdForPricing(modelId) {
    const match = /^(.*)-\d+(?:\.\d+)?[km](?:-\d+)?(-fast)?$/.exec(modelId);
    if (match) {
        return { baseId: `${match[1]}${match[2] ?? ""}`, longContextEntry: true };
    }
    return { baseId: modelId, longContextEntry: false };
}
/**
 * True when Fast is its own catalog entry: a published Fast rate, or a Fast
 * mode the docs name without a number. Catalog code splits those variants
 * into a `-fast` entry so they do not inherit the base rate.
 */
export function hasCursorFastPricing(modelId) {
    const fastId = `${modelId}-fast`;
    return Object.prototype.hasOwnProperty.call(CURSOR_MODEL_COSTS, fastId)
        || Object.prototype.hasOwnProperty.call(CURSOR_UNPRICED_MODEL_REASONS, fastId);
}
function asMutableCost(value) {
    const copy = { input: value.input, output: value.output };
    if (value.cache_read !== undefined)
        copy.cache_read = value.cache_read;
    if (value.cache_write !== undefined)
        copy.cache_write = value.cache_write;
    if (value.context_over_200k) {
        copy.context_over_200k = asMutableCost(value.context_over_200k);
    }
    if (value.tiers) {
        copy.tiers = value.tiers.map((tier) => {
            const copyTier = {
                tier: { type: "context", size: tier.tier.size },
                input: tier.input,
                output: tier.output,
            };
            if (tier.cache_read !== undefined)
                copyTier.cache_read = tier.cache_read;
            if (tier.cache_write !== undefined)
                copyTier.cache_write = tier.cache_write;
            return copyTier;
        });
    }
    return copy;
}
function flatCost(value) {
    const copy = { input: value.input, output: value.output };
    if (value.cache_read !== undefined)
        copy.cache_read = value.cache_read;
    if (value.cache_write !== undefined)
        copy.cache_write = value.cache_write;
    return copy;
}
/**
 * The rate OpenCode charges once `promptTokens` of input (including cache)
 * are known. The largest context tier the prompt exceeds wins. A prompt
 * equal to the threshold stays on the lower rate, matching OpenCode 1.19.6
 * and 2.3.2 (`prompt > size`). `context_over_200k` is the 200k tier.
 */
export function costForPrompt(cost, promptTokens) {
    const candidates = [];
    for (const tier of cost.tiers ?? []) {
        if (tier.tier.type === "context")
            candidates.push({ size: tier.tier.size, cost: flatCost(tier) });
    }
    if (cost.context_over_200k) {
        candidates.push({ size: 200_000, cost: flatCost(cost.context_over_200k) });
    }
    const chosen = candidates
        .filter((candidate) => promptTokens > candidate.size)
        .sort((left, right) => right.size - left.size)[0];
    return chosen?.cost ?? flatCost(cost);
}
/**
 * Look up classic OpenCode cost for a catalog / wire model id.
 * Synthetic `-1m` entries retain both base and documented long-context rates.
 * Synthetic `-fast` entries are stored as their own keys.
 */
export function getCursorModelCost(modelId) {
    const costs = CURSOR_MODEL_COSTS;
    const baseId = wireModelIdForPricing(modelId).baseId;
    // A priced wire id wins over suffix stripping (`-<n>k` / `-<n>m` may be real).
    const found = Object.hasOwn(costs, modelId)
        ? costs[modelId]
        : Object.hasOwn(costs, baseId) ? costs[baseId] : undefined;
    if (!found)
        return undefined;
    return asMutableCost(found);
}
export function applyCursorModelCost(modelId, entry) {
    const modelCost = getCursorModelCost(modelId);
    if (!modelCost)
        return entry;
    return { ...entry, cost: modelCost };
}
/** Convert classic cost → OpenCode 2.0 `Model.Info.cost` array. */
export function toOpenCode2Costs(cost) {
    if (!cost)
        return [];
    const out = [
        {
            input: cost.input,
            output: cost.output,
            cache: {
                read: cost.cache_read ?? 0,
                write: cost.cache_write ?? 0,
            },
        },
    ];
    const tiers = [
        ...(cost.tiers ?? []).map((tier) => ({
            size: tier.tier.size,
            input: tier.input,
            output: tier.output,
            cache_read: tier.cache_read,
            cache_write: tier.cache_write,
        })),
        ...(cost.context_over_200k
            ? [{
                    size: 200_000,
                    input: cost.context_over_200k.input,
                    output: cost.context_over_200k.output,
                    cache_read: cost.context_over_200k.cache_read,
                    cache_write: cost.context_over_200k.cache_write,
                }]
            : []),
    ].sort((left, right) => left.size - right.size);
    for (const tier of tiers) {
        out.push({
            tier: { type: "context", size: tier.size },
            input: tier.input,
            output: tier.output,
            cache: {
                read: tier.cache_read ?? 0,
                write: tier.cache_write ?? 0,
            },
        });
    }
    return out;
}
/**
 * Coverage helper for maintainer checks.
 * An explicit exception counts as covered without supplying a rate.
 */
export function checkCursorPricingCoverage(modelIds) {
    const priced = [];
    const missing = [];
    for (const modelId of modelIds) {
        if (CURSOR_UNPRICED_MODEL_IDS.includes(modelId) || getCursorModelCost(modelId))
            priced.push(modelId);
        else
            missing.push(modelId);
    }
    return { priced, missing };
}
