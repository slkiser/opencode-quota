import { attachmentLimits } from "../attachment-limits.js";
import { type NativeMediaOptions } from "../native-media.js";
import type { PluginContext, SessionContext, SessionPrompt } from "./types.js";
type Limits = ReturnType<typeof attachmentLimits>;
type ResolveTarget = (id: string) => {
    wire: string;
    limits: Limits;
} | undefined;
export declare function admitAttachments(ctx: PluginContext, event: SessionPrompt, options: NativeMediaOptions, resolve: ResolveTarget): Promise<void>;
export declare function includeAttachments(ctx: PluginContext, event: SessionContext, options: NativeMediaOptions | undefined, wire: string | undefined, limits?: Limits): Promise<void>;
export {};
