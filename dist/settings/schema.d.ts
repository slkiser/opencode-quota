import type { Node } from "jsonc-parser";
import {
  describeQuotaProviderRequest,
  type QuotaProviderDefinition,
} from "../lib/quota-providers.js";
import { SETTINGS_SCHEMA, type SettingRule, type Settings as SharedSettings } from "./display.js";
import {
  CHANGED_SINCE_REVIEW,
  setPath,
  THEME_COLOR_NAMES,
  UNSET_IS_NOT_DEFAULT,
} from "./shared.js";
export {
  CHANGED_SINCE_REVIEW,
  SETTINGS_SCHEMA,
  type SettingRule,
  setPath,
  THEME_COLOR_NAMES,
  UNSET_IS_NOT_DEFAULT,
};
export type Settings = SharedSettings<QuotaProviderDefinition>;
export declare const defaultSettings: () => {
  collapsed: {
    hidden: string[];
    providerOrder: string[];
    rowOrder: Record<string, string[]>;
    runsOut: boolean;
    show: boolean;
    window: Record<string, "lowest" | import("../core/types.js").QuotaWindow>;
  };
  colors: {
    account:
      | "accent"
      | "bar"
      | "blue"
      | "green"
      | "muted"
      | "red"
      | "text"
      | "yellow"
      | `#${string}`
      | undefined;
    arrows:
      | "accent"
      | "bar"
      | "blue"
      | "green"
      | "muted"
      | "red"
      | "text"
      | "yellow"
      | `#${string}`
      | undefined;
    empty:
      | "accent"
      | "bar"
      | "blue"
      | "green"
      | "muted"
      | "red"
      | "text"
      | "yellow"
      | `#${string}`
      | undefined;
    error:
      | "accent"
      | "bar"
      | "blue"
      | "green"
      | "muted"
      | "red"
      | "text"
      | "yellow"
      | `#${string}`
      | undefined;
    good:
      | "accent"
      | "bar"
      | "blue"
      | "green"
      | "muted"
      | "red"
      | "text"
      | "yellow"
      | `#${string}`
      | undefined;
    label:
      | "accent"
      | "bar"
      | "blue"
      | "green"
      | "muted"
      | "red"
      | "text"
      | "yellow"
      | `#${string}`
      | undefined;
    levelBy: "left" | "pace";
    low:
      | "accent"
      | "bar"
      | "blue"
      | "green"
      | "muted"
      | "red"
      | "text"
      | "yellow"
      | `#${string}`
      | undefined;
    lowBelow: number;
    percent:
      | "accent"
      | "bar"
      | "blue"
      | "green"
      | "muted"
      | "red"
      | "text"
      | "yellow"
      | `#${string}`
      | undefined;
    provider:
      | "accent"
      | "bar"
      | "blue"
      | "green"
      | "muted"
      | "red"
      | "text"
      | "yellow"
      | `#${string}`
      | undefined;
    reset:
      | "accent"
      | "bar"
      | "blue"
      | "green"
      | "muted"
      | "red"
      | "text"
      | "yellow"
      | `#${string}`
      | undefined;
    separator:
      | "accent"
      | "bar"
      | "blue"
      | "green"
      | "muted"
      | "red"
      | "text"
      | "yellow"
      | `#${string}`
      | undefined;
    statusName:
      | "accent"
      | "bar"
      | "blue"
      | "green"
      | "muted"
      | "red"
      | "text"
      | "yellow"
      | `#${string}`
      | undefined;
    title:
      | "accent"
      | "bar"
      | "blue"
      | "green"
      | "muted"
      | "red"
      | "text"
      | "yellow"
      | `#${string}`
      | undefined;
    value:
      | "accent"
      | "bar"
      | "blue"
      | "green"
      | "muted"
      | "red"
      | "text"
      | "yellow"
      | `#${string}`
      | undefined;
    warning:
      | "accent"
      | "bar"
      | "blue"
      | "green"
      | "muted"
      | "red"
      | "text"
      | "yellow"
      | `#${string}`
      | undefined;
    warningBelow: number;
  };
  layout: {
    bar: "blocks" | "dots" | "line" | "none" | "shades" | "squares";
    barWidth: number | "fill";
    evenUse: boolean;
    indent: number;
    labelWidth: number;
    providerGap: number;
    separator: string;
  };
  providers: {
    anthropic: {
      binaryPath: string;
    };
    checking: {
      minIntervalMs: number;
      requestTimeoutMs: number;
      waitForQuotaReset: boolean;
    };
    cursor: {
      billingCycleStartDay: number | null;
      includedApiUsd: number | null;
      plan: "none" | "pro" | "pro-plus" | "ultra";
    };
    custom: QuotaProviderDefinition[];
    off: string[];
    openai: {
      codexCliSource: boolean;
    };
    opencode: {
      monthlyLimitUsd: number | null;
    };
    pricing: {
      autoRefreshDays: number;
      source: "auto" | "bundled" | "runtime";
    };
  };
  sidebar: {
    hidden: string[];
    names: Record<string, string>;
    providerOrder: string[];
    rowOrder: Record<string, string[]>;
    runsOut: boolean;
    sessionTokens: boolean;
    show: boolean;
  };
  statusLine: {
    autoScrollSeconds: number;
    composerPill: boolean;
    detail: "auto" | "bar" | "full" | "numbers" | "one" | "reset";
    hidden: string[];
    home: boolean;
    providerOrder: string[];
    rowOrder: Record<string, string[]>;
    runsOut: boolean;
    show: boolean;
    width: number;
    window: Record<string, "lowest" | import("../core/types.js").QuotaWindow>;
    withSidePanel: boolean;
    withSidebar: boolean;
  };
  system: {
    exportFile: boolean;
    exportPath: string;
    oldCommands: boolean;
    telemetry: boolean;
  };
  toast: {
    afterCompaction: boolean;
    afterQuestion: boolean;
    afterReply: "always" | "low" | "off";
    hidden: string[];
    layout: "detailed" | "grouped";
    names: Record<string, string>;
    providerOrder: string[];
    resetNotice: "all" | "off" | "weekly";
    rowOrder: Record<string, string[]>;
    runsOut: boolean;
    seconds: number;
    sessionTokens: boolean;
    show: boolean;
    whenAllFail: boolean;
  };
  version: number;
  words: {
    detail: "detailed" | "summary";
    onlyCurrentModel: boolean;
    percent: "bare" | "left" | "remaining" | "used";
    reset: "compact" | "decimal" | "exact" | "percent" | "short" | "smart";
    resetDecimals: number;
    rowNames: "full" | "short";
    sessionTokens: "current" | "tree";
  };
};
type Patch<T> = T extends readonly unknown[]
  ? T
  : T extends object
    ? {
        [K in keyof T]?: Patch<T[K]> | null;
      }
    : T;
/** A JSON merge patch of the settings: objects merge, null resets a key or a whole group. */
export type SettingsPatch = Patch<Settings>;
export declare function isSettingsGroup(key: string): boolean;
/** Whether `key` is a file-only setting or a group that holds one. */
export declare function isFileOnly(key: string): boolean;
/** The names directly inside `group` ("" = the top level), in file order. */
export declare function keysUnder(group: string): string[];
/**
 * A provider's id as `providers.off` stores it: the same id, except "custom" for the custom
 * providers, which the registry and their rows call "quota-providers".
 */
export declare function offProviderId(providerId: string): string;
/** Provider ids `providers.off` accepts; `custom` switches all custom providers off. */
export declare const PROVIDER_IDS: readonly string[];
/** What a rule accepts, in words, for issue messages and the agent tools. */
export declare function describeRule(rule: SettingRule): string;
export type SettingsIssue = {
  key: string;
  message: string;
};
/** A checked value: `value` to use when present, and what was wrong with it. */
export type CheckedSetting = {
  value?: unknown;
  issues: SettingsIssue[];
};
export declare function isRecordSetting(key: string): boolean;
/** Checks one value against its rule; `key` must be in SETTINGS_SCHEMA. */
export declare function checkSetting(key: string, value: unknown): CheckedSetting;
/** One `key: value` a file or a patch sets, in the order it sets them. */
type Assignment = {
  key: string;
  value: unknown;
};
/** How to walk a value: plain JSON values, or jsonc-parser nodes (which keep duplicate keys). */
type Walker<T> = {
  entries(value: T): Array<[string, T]> | undefined;
  leaf(value: T): unknown;
};
export declare const PLAIN_WALKER: Walker<unknown>;
export declare const NODE_WALKER: Walker<Node>;
/** A file sets a key twice: reading uses the last valid value, saving refuses. */
export declare const DUPLICATE_KEY = "duplicate key; the last valid value is used";
/** A name with a dot ("words.percent") is not read (settings nest), and saving refuses it. */
export declare const DOTTED_KEY = "a key with a dot is not read";
/**
 * The settings an object sets, as dotted keys in order. Unknown, duplicate and dotted keys
 * become issues; a group set to something other than an object becomes an assignment of the group
 * key, so the caller decides (an issue when reading, a reset when a patch says null). An issue
 * names a settings key, or the position of a name that is not one: a name that is not a setting
 * is never repeated, so a secret typed as a key name stays out of every message.
 */
export declare function flattenSettings<T>(
  walker: Walker<T>,
  value: T,
  prefix?: string,
): {
  assignments: Assignment[];
  issues: SettingsIssue[];
};
/**
 * The defaults with every valid assignment applied in order. An invalid value is reported and
 * changes nothing, so a bad value later in the file never replaces a good one before it.
 */
export declare function settingsFrom(assignments: readonly Assignment[]): {
  settings: Settings;
  issues: SettingsIssue[];
  fromFile: string[];
};
/**
 * Every setting whose value differs between `before` and `after`. With the keys each file sets,
 * a setting in `UNSET_IS_NOT_DEFAULT` the file does not set is null, so setting it to its
 * default or removing it is a change too.
 */
export declare function diffSettings(
  before: Settings,
  after: Settings,
  fromFile?: {
    before: readonly string[];
    after: readonly string[];
  },
): Array<{
  key: string;
  before: unknown;
  after: unknown;
}>;
/** A custom provider as the quota window's Providers tab shows it, with its on/off switch. */
export type CustomProviderSwitch = {
  id: string;
  label: string;
  enabled: boolean;
  /** Where it sends its key, and which key; null for a local estimate, which sends nothing. */
  request: ReturnType<typeof describeQuotaProviderRequest>;
  /** `customProviderFingerprint`: switching it on sends it back, so it is this definition. */
  fingerprint: string;
};
/**
 * A hash of what the user checks before switching a custom provider on (`request`) and of the
 * fields that decide where its request goes and which key it reads.
 */
export declare function customProviderFingerprint(definition: QuotaProviderDefinition): string;
/** The file settings a client shows and edits in the quota window. */
export type ClientSettings = {
  /** Every setting but `version` and the file-only ones, by dotted key ("words.percent"). */
  values: Record<string, unknown>;
  /**
   * The keys of `values` that settings.jsonc sets, with an invalid value too (shown as its
   * default); the others follow their defaults.
   */
  fromFile: string[];
  /** The ids `providers.off` takes, with their names. */
  providers: Array<{
    id: string;
    label: string;
  }>;
  /** The custom providers in settings.jsonc, without the retired estimate's leftover tuning. */
  custom: CustomProviderSwitch[];
};
/** `fromFile` and `issues` as `loadSettings` returns them. */
export declare function clientSettings({
  settings,
  fromFile: fileKeys,
  issues,
}: {
  settings: Settings;
  fromFile: readonly string[];
  issues: readonly SettingsIssue[];
}): ClientSettings;
