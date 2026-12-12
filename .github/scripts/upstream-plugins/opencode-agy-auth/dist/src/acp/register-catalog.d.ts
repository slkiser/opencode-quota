import type { AcpModelInfo } from "./process";
import type { OpenCodeV2Registration } from "./types";
export declare const AGY_ACP_PROVIDER_NAME = "Antigravity CLI (ACP)";
export declare const DEFAULT_CONTEXT_LIMIT = 1048576;
/**
 * `aisdk:` package URL of the placeholder module. The bundle ships it as
 * `dist/sdk-placeholder.js` next to `dist/index.js`; from source (tests) the
 * sibling is `sdk-placeholder.ts`.
 */
export declare function placeholderPackage(base?: string): string;
/**
 * In-memory list of the models agy reports. The catalog transform reads it on
 * every run; `set` asks the host to re-run the transform when the list changes.
 * Nothing is persisted: when agy cannot be asked, the provider has no models.
 */
export declare class ModelRegistry {
    private readonly reload;
    private readonly log;
    private models;
    private readonly contextLimits;
    constructor(reload: () => Promise<void> | void, log: (level: "warn", msg: string) => void);
    list(): AcpModelInfo[];
    private triggerReload;
    /** Replaces the list; reloads the catalog only when ids, names, or limits changed. Returns whether it changed. */
    set(models: AcpModelInfo[]): Promise<boolean>;
    /** Records a model's context limit; reloads only when a registered model's effective limit changes. */
    setContextLimit(modelId: string, size: number): Promise<boolean>;
}
/** Mutates an OpenCode provider record into the google-agy-acp provider. */
export declare function applyProviderRecord(p: any, pkg: string): void;
/**
 * Mutates an OpenCode model record. No variants: agy model ids already carry the
 * thinking level (`gemini-4-neon-low`), and selecting one sets agy's
 * `thought_level`. Cost is zero: agy bills the Google account, not OpenCode.
 */
export declare function applyModelRecord(m: any, model: AcpModelInfo): void;
export declare function isRegistration(value: unknown): value is OpenCodeV2Registration;
/** Registers the provider and its models with whichever catalog API the host exposes. */
export declare function registerCatalog(ctx: any, pkg: string, models: () => AcpModelInfo[]): Promise<OpenCodeV2Registration[]>;
