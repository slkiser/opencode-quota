/** Settings rules, defaults and display values shared by the server, TUI and Desktop. */
import type { QuotaWindow } from "../core/types.js";
import { THEME_COLOR_NAMES } from "./shared.js";
type NumberBounds = {
    min?: number;
    above?: number;
    max?: number;
};
export type SettingRule = ({
    kind: "boolean";
} | {
    kind: "choice";
    values: readonly string[];
}
/**
 * `above` is an exclusive lower bound, `min` and `max` inclusive ones. `word` is a word the
 * setting takes instead of a number ("fill").
 */
 | ({
    kind: "number";
    integer: boolean;
    nullable?: boolean;
    word?: string;
} & NumberBounds)
/** An absolute or `~/` path without `..`; also "" or a command name when allowed. */
 | {
    kind: "path";
    allowEmpty?: boolean;
    allowCommand?: boolean;
} | {
    kind: "providers" | "customProviders" | "strings" | "names" | "rowOrder" | "window" | "color";
} | {
    kind: "separator";
    maxLength: number;
}) & {
    default: unknown;
    /** Only the file sets it (by hand or by an agent): `saveSettings` needs `allowFileOnly`. */
    fileOnly?: boolean;
};
/** Every setting by its dotted key with its default, in the order a new file lists them. */
export declare const SETTINGS_SCHEMA: {
    readonly version: {
        readonly kind: "number";
        readonly integer: true;
        readonly min: number;
        readonly max: number | undefined;
        readonly default: 6;
    };
    readonly "sidebar.show": {
        readonly kind: "boolean";
        readonly default: boolean;
    };
    readonly "sidebar.sessionTokens": {
        readonly kind: "boolean";
        readonly default: boolean;
    };
    readonly "sidebar.runsOut": {
        readonly kind: "boolean";
        readonly default: boolean;
    };
    readonly "sidebar.hidden": {
        readonly kind: "strings";
        readonly default: readonly [];
    };
    readonly "sidebar.providerOrder": {
        readonly kind: "strings";
        readonly default: readonly [];
    };
    readonly "sidebar.rowOrder": {
        readonly kind: "rowOrder";
        readonly default: {};
    };
    readonly "sidebar.names": {
        readonly kind: "names";
        readonly default: {};
    };
    readonly "collapsed.show": {
        readonly kind: "boolean";
        readonly default: boolean;
    };
    readonly "collapsed.runsOut": {
        readonly kind: "boolean";
        readonly default: boolean;
    };
    readonly "collapsed.hidden": {
        readonly kind: "strings";
        readonly default: readonly [];
    };
    readonly "collapsed.providerOrder": {
        readonly kind: "strings";
        readonly default: readonly [];
    };
    readonly "collapsed.rowOrder": {
        readonly kind: "rowOrder";
        readonly default: {};
    };
    /** A window by provider id; `ALL_PROVIDERS` ("*") for every provider without its own. */
    readonly "collapsed.window": {
        readonly kind: "window";
        readonly default: {};
    };
    readonly "statusLine.show": {
        readonly kind: "boolean";
        readonly default: boolean;
    };
    /** The TUI's: also while a sidebar panel shows quota; else only when none is on screen. */
    readonly "statusLine.withSidebar": {
        readonly kind: "boolean";
        readonly default: boolean;
    };
    /** Desktop's: also while the Quota tab shows in the side panel; else only when it does not. */
    readonly "statusLine.withSidePanel": {
        readonly kind: "boolean";
        readonly default: boolean;
    };
    /** Desktop's: the pill above the message box; else only the bottom strip shows. */
    readonly "statusLine.composerPill": {
        readonly kind: "boolean";
        readonly default: boolean;
    };
    readonly "statusLine.runsOut": {
        readonly kind: "boolean";
        readonly default: boolean;
    };
    readonly "statusLine.hidden": {
        readonly kind: "strings";
        readonly default: readonly [];
    };
    readonly "statusLine.providerOrder": {
        readonly kind: "strings";
        readonly default: readonly [];
    };
    readonly "statusLine.rowOrder": {
        readonly kind: "rowOrder";
        readonly default: {};
    };
    readonly "statusLine.window": {
        readonly kind: "window";
        readonly default: {};
    };
    readonly "statusLine.detail": {
        readonly kind: "choice";
        readonly values: readonly ["auto", "one", "full", "bar", "reset", "numbers"];
        readonly default: "auto" | "bar" | "full" | "numbers" | "one" | "reset";
    };
    readonly "statusLine.width": {
        readonly kind: "number";
        readonly integer: true;
        readonly min: number;
        readonly max: number | undefined;
        readonly default: 0;
    };
    readonly "statusLine.autoScrollSeconds": {
        readonly kind: "number";
        readonly integer: true;
        readonly min: number;
        readonly max: number | undefined;
        readonly default: 0;
    };
    readonly "statusLine.home": {
        readonly kind: "boolean";
        readonly default: boolean;
    };
    readonly "toast.show": {
        readonly kind: "boolean";
        readonly default: boolean;
    };
    readonly "toast.runsOut": {
        readonly kind: "boolean";
        readonly default: boolean;
    };
    readonly "toast.hidden": {
        readonly kind: "strings";
        readonly default: readonly [];
    };
    readonly "toast.providerOrder": {
        readonly kind: "strings";
        readonly default: readonly [];
    };
    readonly "toast.rowOrder": {
        readonly kind: "rowOrder";
        readonly default: {};
    };
    readonly "toast.names": {
        readonly kind: "names";
        readonly default: {};
    };
    readonly "toast.afterReply": {
        readonly kind: "choice";
        readonly values: readonly ["off", "always", "low"];
        readonly default: "always" | "low" | "off";
    };
    readonly "toast.afterQuestion": {
        readonly kind: "boolean";
        readonly default: boolean;
    };
    readonly "toast.afterCompaction": {
        readonly kind: "boolean";
        readonly default: boolean;
    };
    readonly "toast.whenAllFail": {
        readonly kind: "boolean";
        readonly default: boolean;
    };
    readonly "toast.resetNotice": {
        readonly kind: "choice";
        readonly values: readonly ["off", "weekly", "all"];
        readonly default: "all" | "off" | "weekly";
    };
    /** "grouped": a line per row under its provider; "detailed": v5's two lines per row. */
    readonly "toast.layout": {
        readonly kind: "choice";
        readonly values: readonly ["grouped", "detailed"];
        readonly default: "detailed" | "grouped";
    };
    readonly "toast.seconds": {
        readonly kind: "number";
        readonly integer: true;
        readonly min: number;
        readonly max: number | undefined;
        readonly default: 9;
    };
    readonly "toast.sessionTokens": {
        readonly kind: "boolean";
        readonly default: boolean;
    };
    readonly "colors.good": {
        readonly kind: "color";
        readonly default: undefined;
    };
    readonly "colors.warning": {
        readonly kind: "color";
        readonly default: undefined;
    };
    readonly "colors.low": {
        readonly kind: "color";
        readonly default: undefined;
    };
    readonly "colors.empty": {
        readonly kind: "color";
        readonly default: undefined;
    };
    readonly "colors.title": {
        readonly kind: "color";
        readonly default: undefined;
    };
    readonly "colors.provider": {
        readonly kind: "color";
        readonly default: undefined;
    };
    readonly "colors.account": {
        readonly kind: "color";
        readonly default: undefined;
    };
    readonly "colors.label": {
        readonly kind: "color";
        readonly default: undefined;
    };
    readonly "colors.percent": {
        readonly kind: "color";
        readonly default: undefined;
    };
    readonly "colors.reset": {
        readonly kind: "color";
        readonly default: undefined;
    };
    readonly "colors.value": {
        readonly kind: "color";
        readonly default: undefined;
    };
    readonly "colors.error": {
        readonly kind: "color";
        readonly default: undefined;
    };
    readonly "colors.statusName": {
        readonly kind: "color";
        readonly default: undefined;
    };
    readonly "colors.separator": {
        readonly kind: "color";
        readonly default: undefined;
    };
    readonly "colors.arrows": {
        readonly kind: "color";
        readonly default: undefined;
    };
    /**
     * What the bar colors follow: "left", the share left against the two levels below; "pace", how
     * fast the limit is used against even use until its reset (the share left without a reset).
     */
    readonly "colors.levelBy": {
        readonly kind: "choice";
        readonly values: readonly ["left", "pace"];
        readonly default: "left" | "pace";
    };
    readonly "colors.warningBelow": {
        readonly kind: "number";
        readonly integer: true;
        readonly min: number;
        readonly max: number | undefined;
        readonly default: 50;
    };
    readonly "colors.lowBelow": {
        readonly kind: "number";
        readonly integer: true;
        readonly min: number;
        readonly max: number | undefined;
        readonly default: 20;
    };
    readonly "layout.bar": {
        readonly kind: "choice";
        readonly values: readonly ["blocks", "shades", "line", "squares", "dots", "none"];
        readonly default: "blocks" | "dots" | "line" | "none" | "shades" | "squares";
    };
    /** "fill": the room the other columns leave, up to each place's most. */
    readonly "layout.barWidth": {
        readonly kind: "number";
        readonly integer: true;
        readonly min: number;
        readonly max: number | undefined;
        readonly word: "fill";
        readonly default: "fill";
    };
    /** The ┃ mark where even use would be, in every place's bars, the Limits tab's too. */
    readonly "layout.evenUse": {
        readonly kind: "boolean";
        readonly default: boolean;
    };
    readonly "layout.indent": {
        readonly kind: "number";
        readonly integer: true;
        readonly min: number;
        readonly max: number | undefined;
        readonly default: 1;
    };
    /** The most columns a row name takes; the name column fits the names next to a bar. */
    readonly "layout.labelWidth": {
        readonly kind: "number";
        readonly integer: true;
        readonly min: number;
        readonly max: number | undefined;
        readonly default: 8;
    };
    /** Empty lines between providers in the sidebar. */
    readonly "layout.providerGap": {
        readonly kind: "number";
        readonly integer: true;
        readonly min: number;
        readonly max: number | undefined;
        readonly default: 1;
    };
    /** Between providers on the status line. */
    readonly "layout.separator": {
        readonly kind: "separator";
        readonly maxLength: 5;
        readonly default: " · ";
    };
    /**
     * The share every client shows: "58% left", "58% remaining", "58%", or "42% used". `used` also
     * fills the bars and their even-use mark with the share used. The expanded sidebar panel says
     * the word in its title ("▼ Quota used") and leaves it off its rows; other places keep it.
     */
    readonly "words.percent": {
        readonly kind: "choice";
        readonly values: readonly ["left", "remaining", "bare", "used"];
        readonly default: "bare" | "left" | "remaining" | "used";
    };
    /**
     * "4.5d" (smart), "2h 14m", "2h14m", "2h", "2.2h" (with `resetDecimals`), or "percent": the
     * share of the window's time left (used, with `percent` "used"), then the time in its largest
     * unit ("58%/91% 4d"); that time alone when the window's start is unknown.
     */
    readonly "words.reset": {
        readonly kind: "choice";
        readonly values: readonly ["smart", "exact", "compact", "short", "decimal", "percent"];
        readonly default: "compact" | "decimal" | "exact" | "percent" | "short" | "smart";
    };
    /** Decimals of the "decimal" reset style. */
    readonly "words.resetDecimals": {
        readonly kind: "number";
        readonly integer: true;
        readonly min: number;
        readonly max: number | undefined;
        readonly default: 1;
    };
    /**
     * How the sidebar, the collapsed panel, the status line and toasts name a row: "short" by its
     * window ("5h", "7d") unless another row of its provider has the same one, "full" by its label.
     * A row you renamed shows your name in both.
     */
    readonly "words.rowNames": {
        readonly kind: "choice";
        readonly values: readonly ["short", "full"];
        readonly default: "full" | "short";
    };
    /** "detailed" also shows supplementary rows. */
    readonly "words.detail": {
        readonly kind: "choice";
        readonly values: readonly ["summary", "detailed"];
        readonly default: "detailed" | "summary";
    };
    /** Show only the providers serving the session's current model. */
    readonly "words.onlyCurrentModel": {
        readonly kind: "boolean";
        readonly default: boolean;
    };
    /** Session tokens of this session, or with its subagents. */
    readonly "words.sessionTokens": {
        readonly kind: "choice";
        readonly values: readonly ["current", "tree"];
        readonly default: "current" | "tree";
    };
    readonly "providers.off": {
        readonly kind: "providers";
        readonly default: readonly [];
    };
    readonly "providers.custom": {
        readonly kind: "customProviders";
        readonly default: readonly [];
        readonly fileOnly: true;
    };
    /** The Claude CLI quota runs for Claude limits. */
    readonly "providers.anthropic.binaryPath": {
        readonly kind: "path";
        readonly allowCommand: true;
        readonly default: "claude";
        readonly fileOnly: true;
    };
    readonly "providers.cursor.plan": {
        readonly kind: "choice";
        readonly values: readonly ["none", "pro", "pro-plus", "ultra"];
        readonly default: "none" | "pro" | "pro-plus" | "ultra";
    };
    readonly "providers.cursor.includedApiUsd": {
        readonly kind: "number";
        readonly integer: false;
        readonly above: 0;
        readonly nullable: true;
        readonly default: null;
    };
    readonly "providers.cursor.billingCycleStartDay": {
        readonly kind: "number";
        readonly integer: true;
        readonly min: number;
        readonly max: number | undefined;
        readonly nullable: true;
        readonly default: null;
    };
    /** Read the Codex CLI's own sign-in for ChatGPT quota. */
    readonly "providers.openai.codexCliSource": {
        readonly kind: "boolean";
        readonly default: boolean;
    };
    readonly "providers.opencode.monthlyLimitUsd": {
        readonly kind: "number";
        readonly integer: false;
        readonly above: 0;
        readonly nullable: true;
        readonly default: null;
    };
    readonly "providers.checking.minIntervalMs": {
        readonly kind: "number";
        readonly integer: false;
        readonly above: 0;
        readonly default: number;
    };
    readonly "providers.checking.requestTimeoutMs": {
        readonly kind: "number";
        readonly integer: false;
        readonly above: 0;
        readonly default: number;
    };
    readonly "providers.checking.waitForQuotaReset": {
        readonly kind: "boolean";
        readonly default: boolean;
    };
    readonly "providers.pricing.source": {
        readonly kind: "choice";
        readonly values: readonly ["auto", "bundled", "runtime"];
        readonly default: "auto" | "bundled" | "runtime";
    };
    readonly "providers.pricing.autoRefreshDays": {
        readonly kind: "number";
        readonly integer: true;
        readonly min: number;
        readonly max: number | undefined;
        readonly default: 7;
    };
    readonly "system.exportFile": {
        readonly kind: "boolean";
        readonly default: boolean;
    };
    /** "" = `$XDG_CACHE_HOME/opencode/quota-export.json`. */
    readonly "system.exportPath": {
        readonly kind: "path";
        readonly allowEmpty: true;
        readonly default: "";
        readonly fileOnly: true;
    };
    readonly "system.telemetry": {
        readonly kind: "boolean";
        readonly default: boolean;
    };
    /** The 4.x and 5.x /tokens_* commands, each `/quota_usage` on its range. */
    readonly "system.oldCommands": {
        readonly kind: "boolean";
        readonly default: boolean;
    };
};
type KindValue<CustomProvider> = {
    boolean: boolean;
    number: number;
    path: string;
    providers: string[];
    strings: string[];
    names: Record<string, string>;
    rowOrder: Record<string, string[]>;
    window: Record<string, "lowest" | QuotaWindow>;
    color: (typeof THEME_COLOR_NAMES)[number] | `#${string}` | undefined;
    separator: string;
    customProviders: CustomProvider[];
};
type ValueOf<R, CustomProvider> = R extends {
    values: readonly (infer V)[];
} ? V : R extends {
    word: infer W extends string;
} ? number | W : R extends {
    nullable: true;
} ? number | null : R extends {
    kind: infer K extends keyof KindValue<CustomProvider>;
} ? KindValue<CustomProvider>[K] : never;
type Head<K> = K extends `${infer Group}.${string}` ? Group : K;
type Under<T, Group extends string> = {
    [K in keyof T as K extends `${Group}.${infer Rest}` ? Rest : never]: T[K];
};
/** `{ "a.b": X }` as `{ a: { b: X } }`. */
type Nest<T> = {
    [K in keyof T as Head<K>]: K extends `${infer Group}.${string}` ? Nest<Under<T, Group>> : T[K];
};
type Schema = typeof SETTINGS_SCHEMA;
export type Settings<CustomProvider = never> = Nest<{
    -readonly [K in keyof Schema]: ValueOf<Schema[K], CustomProvider>;
}>;
export declare const SURFACE_GROUPS: readonly ["sidebar", "collapsed", "statusLine", "toast", "colors", "layout", "words"];
export type SurfaceSettings = Pick<Settings, (typeof SURFACE_GROUPS)[number]>;
/** The theme color each role follows unless its setting picks another. */
export declare const ROLE_THEME: {
    readonly good: "green";
    readonly warning: "yellow";
    readonly low: "red";
    readonly empty: "muted";
    readonly title: "text";
    readonly provider: "text";
    readonly account: "muted";
    readonly label: "text";
    readonly percent: "bar";
    readonly reset: "muted";
    readonly value: "muted";
    readonly error: "red";
    readonly statusName: "muted";
    readonly separator: "muted";
    readonly arrows: "accent";
};
export type ColorRole = keyof typeof ROLE_THEME;
/** Checks the plain value kinds; paths and provider definitions are checked by the server. */
export declare function checkValue(rule: SettingRule, value: unknown): {
    value?: unknown;
    valid: boolean;
};
export declare function defaultSettings<CustomProvider = never>(): Settings<CustomProvider>;
/** The display groups in saved values, with defaults for missing or invalid values. */
export declare function settingsFromValues(values: Readonly<Record<string, unknown>>): SurfaceSettings;
export {};
