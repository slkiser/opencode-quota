/**
 * Whether clients show Cursor usage: one switch for every TUI and desktop
 * window, held by the server because both read it there (a desktop plugin has
 * no access to the environment).
 *
 * `CURSOR_USAGE_UI` sets it (`0` off, `1` or unset on). `/cursor-usage` flips
 * it for every session, Location and process through
 * `<host cache>/cursor-usage/ui.json`. The file names the variable's value it
 * was written under and counts only while that is unchanged, so setting the
 * variable always takes effect.
 *
 * A choice made only while none is saved (`ifUnset`) goes to `ui-initial.json`,
 * which counts while `ui.json` holds no choice. The two kinds of save share no
 * file, so neither another process nor another package copy can lose a choice
 * the user made to one of these, whatever the order of their writes.
 */
export declare const CURSOR_USAGE_UI_ENV = "CURSOR_USAGE_UI";
export interface UsageUiOptions {
    readonly cacheRoot?: string;
    readonly env?: Readonly<Record<string, string | undefined>>;
}
export declare function usageUiEnabled(options?: UsageUiOptions): Promise<boolean>;
type SaveOptions = UsageUiOptions & {
    readonly ifUnset?: boolean;
};
/**
 * Saves the choice; false when `ifUnset` found one saved before. That includes
 * one the variable has since overruled, or the caller would overrule it in turn.
 */
export declare function setUsageUiEnabled(enabled: boolean, options?: SaveOptions): Promise<boolean>;
export {};
