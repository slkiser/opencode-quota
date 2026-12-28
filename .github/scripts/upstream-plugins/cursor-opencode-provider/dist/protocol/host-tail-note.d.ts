import type { LanguageModelV3CallOptions } from "@ai-sdk/provider";
export declare const SYSTEM_UPDATE_OPEN = "<system-update>";
export declare const SYSTEM_UPDATE_CLOSE = "</system-update>";
export declare const SYSTEM_REMINDER_OPEN = "<system-reminder>";
export declare const OPENCODE_INSTRUCTIONS: RegExp;
type HostTailNote = {
    notes?: string[];
    media?: unknown[];
};
export declare function wrappedHostNote(text: string, open: string, close: string): boolean;
export declare function isSystemReminder(text: string): boolean;
export declare function hostTailNote(message: LanguageModelV3CallOptions["prompt"][number]): HostTailNote | undefined;
export {};
