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
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { opencodeGlobalCacheDir } from "./context/paths.js";
import { replaceFile } from "./fs-replace.js";
import { USAGE_CACHE_DIR } from "./shared.js";
export const CURSOR_USAGE_UI_ENV = "CURSOR_USAGE_UI";
const CHOICE_VERSION = 1;
/** The variable's trimmed value; empty is the same as unset. */
function variable(options) {
    return (options.env ?? process.env)[CURSOR_USAGE_UI_ENV]?.trim().toLowerCase() ?? "";
}
function choiceFiles(options) {
    const directory = path.join(options.cacheRoot ?? opencodeGlobalCacheDir(), USAGE_CACHE_DIR);
    return { directory, chosen: path.join(directory, "ui.json"), initial: path.join(directory, "ui-initial.json") };
}
async function readChoice(file) {
    try {
        const choice = JSON.parse(await readFile(file, "utf8"));
        if (choice?.version === CHOICE_VERSION && typeof choice.enabled === "boolean") {
            return { enabled: choice.enabled, variable: choice.variable };
        }
    }
    catch {
        // Never saved, or unreadable: it holds no choice.
    }
    return undefined;
}
/** The choice that counts, whatever the variable's value it was made under. */
async function readUsageUiChoice(options) {
    const files = choiceFiles(options);
    // The initial one first: a save writes `ui.json` before it removes that, so one of them is seen.
    const initial = await readChoice(files.initial);
    return await readChoice(files.chosen) ?? initial;
}
export async function usageUiEnabled(options = {}) {
    const saved = await readUsageUiChoice(options);
    const value = variable(options);
    if (saved?.variable === value)
        return saved.enabled;
    return value !== "0" && value !== "false";
}
/** The last save, which the next one waits for, so quick flips of the switch land in order. */
let saving = Promise.resolve();
/**
 * Saves the choice; false when `ifUnset` found one saved before. That includes
 * one the variable has since overruled, or the caller would overrule it in turn.
 */
export function setUsageUiEnabled(enabled, options = {}) {
    const saved = saving.then(() => saveChoice(enabled, options));
    saving = saved.catch(() => { });
    return saved;
}
async function saveChoice(enabled, options) {
    if (options.ifUnset && await readUsageUiChoice(options))
        return false;
    const { directory, chosen, initial } = choiceFiles(options);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const temporary = path.join(directory, `.ui.json.${process.pid}.${randomUUID()}.tmp`);
    try {
        await writeFile(temporary, JSON.stringify({ version: CHOICE_VERSION, enabled, variable: variable(options) }), { mode: 0o600, flag: "wx" });
        await replaceFile(temporary, options.ifUnset ? initial : chosen);
    }
    finally {
        await unlink(temporary).catch(() => { });
    }
    if (options.ifUnset) {
        // An explicit save in another process or package copy may have written `ui.json`
        // and removed `ui-initial.json` before our rename; clean up the late file if so.
        if (await readChoice(chosen)) {
            await unlink(initial).catch(() => { });
            return false;
        }
        return true;
    }
    // Overruled for good, also should `ui.json` get damaged.
    await unlink(initial).catch(() => { });
    return true;
}
