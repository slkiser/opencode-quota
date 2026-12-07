/**
 * OpenCode Free: whether the free models are usable right now, learned only from turns the user
 * already ran. There is no remaining-quota number for this tier, so this provider emits a status
 * row instead of a percentage — never an invented "100% left".
 */
import type { QuotaProvider } from "../lib/entries.js";
export declare const opencodeFreeProvider: QuotaProvider;
