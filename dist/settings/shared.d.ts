/**
 * The parts of the settings schema a client bundles: plain values with no imports, so a client
 * that takes them takes in no provider definition, price list or Node module. `schema.ts`
 * re-exports each of them.
 */
/** The names a color setting takes besides "#rrggbb": theme colors, and the row's bar color. */
export declare const THEME_COLOR_NAMES: readonly [
  "text",
  "muted",
  "accent",
  "green",
  "yellow",
  "red",
  "blue",
  "bar",
];
/** The setting kinds that hold an object by id, which a patch merges entry by entry. */
export declare const RECORD_KINDS: readonly string[];
/**
 * Settings where no value is not the same as the default value: unset, the providers with their
 * own request timeout use it; set, every provider uses that one.
 */
export declare const UNSET_IS_NOT_DEFAULT: ReadonlySet<string>;
/** Why a custom provider is not switched on: its definition is not the one the user saw. */
export declare const CHANGED_SINCE_REVIEW = "changed since you reviewed it; look again";
/** Sets a dotted key in a nested object, making the groups on the way. */
export declare function setPath(target: object, key: string, value: unknown): void;
