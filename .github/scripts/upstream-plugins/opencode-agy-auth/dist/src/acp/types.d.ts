/** The part of the OpenCode client the provider uses: TUI toasts. */
export interface PluginClient {
    tui?: {
        showToast?: (input: {
            body: {
                title?: string;
                message: string;
                variant: "info" | "success" | "warning" | "error";
                duration?: number;
            };
        }) => unknown;
    };
}
export interface OpenCodeV2Registration {
    dispose(): Promise<void> | void;
}
export type OpenCodeV2Cleanup = () => Promise<void> | void;
export interface OpenCodeV2TransformRegistry<T = any> {
    transform: (fn: (target: T) => Promise<void> | void) => Promise<OpenCodeV2Registration | void> | OpenCodeV2Registration | void;
}
/**
 * `session.hook("model.request")` event. OpenCode 2.3 triggers it before each
 * model call; the published typings do not declare it yet, so it is typed here.
 */
export interface ModelRequestEvent {
    sessionID: string;
    kind: string;
    baseURL: string;
    headers: Record<string, string>;
}
/** `session.hook("retry")` event (OpenCode 2.4). */
export interface SessionRetryEvent {
    readonly sessionID?: string;
    readonly attempt?: number;
    readonly model?: {
        readonly id?: string;
        readonly providerID?: string;
    };
    readonly error?: unknown;
    readonly agent?: unknown;
    decision: {
        retry: false;
    } | {
        retry: true;
        delay: number;
    };
}
export interface OpenCodeV2SessionHook {
    (name: "model.request", handler: (ev: ModelRequestEvent) => void | Promise<void>, options?: {
        providerID?: string;
    }): Promise<OpenCodeV2Registration | void> | OpenCodeV2Registration | void;
    (name: "retry", handler: (ev: SessionRetryEvent) => void | Promise<void>, options?: {
        providerID?: string;
    }): Promise<OpenCodeV2Registration | void> | OpenCodeV2Registration | void;
    (name: string, handler: (...args: any[]) => any, options?: {
        providerID?: string;
    }): Promise<OpenCodeV2Registration | void> | OpenCodeV2Registration | void;
}
export interface OpenCodeV2SessionInfo {
    location?: {
        directory?: string;
    };
    fork?: {
        sessionID?: string;
    };
}
export interface OpenCodeV2SessionRegistry {
    hook: OpenCodeV2SessionHook;
    prompt?: (input: any) => Promise<any> | any;
    get?: (input: {
        sessionID: string;
    }) => Promise<OpenCodeV2SessionInfo | undefined> | OpenCodeV2SessionInfo | undefined;
}
export interface OpenCodeV2Event {
    type: string;
    /** Location the event belongs to; the event stream is host-wide. */
    location?: {
        directory?: string;
        workspaceID?: string;
    };
    data?: any;
}
export interface OpenCodeV2EventRegistry {
    subscribe?: (options?: {
        types?: string[];
        signal?: AbortSignal;
    }) => AsyncIterable<OpenCodeV2Event> | Promise<AsyncIterable<OpenCodeV2Event>>;
}
export interface OpenCodeV2PluginLocation {
    root?: string;
    workspace?: string;
    directory?: string;
    /** Set when the session runs in a remote workspace. */
    workspaceID?: string;
}
/** OpenCode 2.3 connection status: only `needs_auth` exists; `undefined` clears it. */
export interface OpenCodeV2ConnectionStatus {
    status: "needs_auth";
    message: string;
    url?: string;
}
export interface OpenCodeV2CommandMethod {
    id: string;
    type: "command";
    label: string;
    command: string[];
}
export interface OpenCodeV2ExternalMethod {
    id: string;
    type: "external";
    label: string;
    form?: Array<{
        key: string;
        type: "boolean";
        title: string;
        description: string;
        default?: boolean;
    }>;
}
export interface OpenCodeV2KeyMethod {
    type: "key";
    label: string;
}
export type OpenCodeV2AuthMethod = OpenCodeV2CommandMethod | OpenCodeV2ExternalMethod | OpenCodeV2KeyMethod;
export interface OpenCodeV2IntegrationConnection {
    active?: (integrationID: string) => Promise<any>;
    resolve?: (connection: any) => Promise<any>;
    status?: (input: {
        integrationID: string;
        connection: any;
        status?: OpenCodeV2ConnectionStatus;
    }) => Promise<void> | void;
}
export interface OpenCodeV2PluginContext {
    /** `reload()` re-runs every catalog transform (legacy OpenCode v2 promise plugins). */
    catalog?: OpenCodeV2TransformRegistry & {
        reload?: () => Promise<void> | void;
    };
    /** Provider catalog transform (`editor.models.update` registers models on OpenCode >= 2.4.0) and reload. */
    provider?: OpenCodeV2TransformRegistry & {
        reload?: () => Promise<void> | void;
    };
    /** Model catalog transform (fallback when `provider` editor lacks `models.update`) and reload. */
    model?: OpenCodeV2TransformRegistry & {
        reload?: () => Promise<void> | void;
    };
    tool: OpenCodeV2TransformRegistry;
    command: OpenCodeV2TransformRegistry;
    session: OpenCodeV2SessionRegistry;
    event?: OpenCodeV2EventRegistry;
    aisdk?: {
        hook: (name: "sdk" | "language", handler: (event: any) => Promise<void> | void) => Promise<OpenCodeV2Registration | void> | OpenCodeV2Registration | void;
    };
    integration?: (OpenCodeV2TransformRegistry | {
        transform?: (transformer: (editor: any) => void) => Promise<OpenCodeV2Registration | void> | OpenCodeV2Registration | void;
    }) & {
        connection?: OpenCodeV2IntegrationConnection;
        reload?: () => Promise<void> | void;
    };
    location: OpenCodeV2PluginLocation;
}
export interface OpenCodeV2PluginDefinition {
    id: string;
    setup: (ctx: OpenCodeV2PluginContext) => Promise<OpenCodeV2Cleanup | void> | OpenCodeV2Cleanup | void;
}
