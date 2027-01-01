/**
 * Commit a staged Cursor image to disk, gated by OpenCode's own permission.
 *
 * Host-neutral on purpose: `./image-save-tool.ts` performs the `tool()` value
 * import from `@opencode-ai/plugin`, which the OpenCode 2.0 entrypoint must not
 * pull in (see the note in `./web-search-tool.ts`). Only that file may import
 * the plugin package; this module is safe on every graph.
 */
import fs from "node:fs";
import path from "node:path";
import { errorMessage, trace } from "./debug.js";
import { imageContentHash } from "./image-input.js";
import { imageFileMatches, nextImagePath, finishCursorImageSave, takePendingCursorImage, } from "./image-staging.js";
/**
 * Marks a refusal that must reach Cursor as `WriteResult.permission_denied`
 * rather than a generic error — the variant its own executor returns and its
 * agent branches on. Both sides of this string are ours, so matching on it is
 * a contract, not a guess at someone else's message.
 */
export const IMAGE_PERMISSION_DENIED_PREFIX = "CursorImagePermissionDenied:";
/**
 * Prove the staged target still resolves inside one of the roots it was mapped
 * into. `remapCursorImageWritePath` already chose the location; this re-checks
 * it against the *real* paths, because a symlink planted between mapping and
 * commit could otherwise redirect the write. Mirrors the containment rule the
 * correlated-edit read applies before answering with complete file content.
 */
export function resolveContainedImagePath(target, allowedRoots) {
    const roots = allowedRoots.filter(Boolean).map((root) => path.resolve(root));
    if (roots.length === 0)
        return { error: "no writable root is configured" };
    const absolute = path.isAbsolute(target) ? path.resolve(target) : path.resolve(roots[0], target);
    // The file need not exist yet; its closest existing ancestor must still
    // resolve inside an allowed root. A dangling symlink at `probe` makes
    // `realpathSync` throw ENOENT even though the link itself exists on disk.
    let probe = absolute;
    let realProbe;
    while (true) {
        try {
            realProbe = fs.realpathSync(probe);
            break;
        }
        catch {
            try {
                if (fs.lstatSync(probe))
                    break;
            }
            catch { /* probe itself does not exist; inspect its parent */ }
            const parent = path.dirname(probe);
            if (parent === probe)
                break;
            probe = parent;
        }
    }
    if (realProbe === undefined)
        return { error: "target path could not be resolved" };
    const suffix = path.relative(probe, absolute);
    const realTarget = suffix ? path.join(realProbe, suffix) : realProbe;
    for (const root of roots) {
        let realRoot;
        try {
            realRoot = fs.realpathSync(root);
        }
        catch {
            realRoot = root;
        }
        const relative = path.relative(realRoot, realTarget);
        if (relative && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)) {
            // Report the root as the caller supplied it (resolved but not realpathed)
            // so callers can compare it against their own roots — on macOS a temp dir
            // realpaths from /var to /private/var and would never match otherwise.
            return { path: realTarget, relative, root };
        }
    }
    return { error: "target path resolves outside the workspace and project folder" };
}
/**
 * Resolve a root the same way the target was resolved. Comparing a realpath
 * target against a lexical root misreads a symlinked project root (macOS
 * /var → /private/var, or a worktree reached through a link) as external.
 */
function realRoot(root) {
    const resolved = path.resolve(root);
    try {
        return fs.realpathSync(resolved);
    }
    catch {
        return resolved;
    }
}
/**
 * Mirror of OpenCode's `containsPath`: a target inside the session directory or
 * worktree is internal. A worktree of `/` is skipped there because it would
 * match every absolute path and silently disable the external gate.
 */
function isInsideProject(target, worktree, directory) {
    for (const root of [directory, worktree]) {
        if (!root || root === "/")
            continue;
        const relative = path.relative(realRoot(root), target);
        if (relative === "")
            return true;
        if (relative && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
            return true;
    }
    return false;
}
/**
 * Execute the commit. `image_id` is the only input: the path and bytes come
 * from this process's staging table, so a caller without a real handle — the
 * model of any provider, replaying a used id, or guessing — writes nothing.
 */
export async function executeCursorImageSave(args, ctx) {
    const imageId = typeof args.image_id === "string" ? args.image_id : "";
    if (!imageId)
        throw new Error("No image id was provided, so there is nothing to save.");
    const image = takePendingCursorImage(imageId);
    if (!image) {
        // Expired, already committed, or never existed. Identical response for all
        // three: nothing here should confirm whether an id was ever valid.
        throw new Error("No pending Cursor image matches that id. It may have already been saved or expired.");
    }
    // The path stays reserved through the permission wait, so another image
    // staged meanwhile under the same name is kept beside it.
    try {
        return await commitCursorImage(image, ctx);
    }
    finally {
        finishCursorImageSave(image.id);
    }
}
async function commitCursorImage(image, ctx) {
    const workspace = ctx.worktree || ctx.directory;
    const allowedRoots = [image.projectDir, workspace].filter((root) => !!root);
    // Each collision consumes one name. The selector owns the bound; each new
    // attempt repeats containment and permission checks for the selected path.
    const attempt = () => saveImageAt(image, ctx, image.path, allowedRoots, workspace);
    let saved = await attempt();
    while (saved === "taken") {
        // Direct staging callers may have supplied the original path alone.
        image.names ??= { original: image.path, hash: imageContentHash(image.data), next: 1 };
        image.path = nextImagePath(image.names, image.data, "stage");
        saved = await attempt();
    }
    if (image.destination)
        image.destination.path = saved.path;
    return saved.result;
}
/**
 * Check, authorize and write `target`. A generated image is created
 * exclusively: a name taken meanwhile by other bytes is reported as "taken",
 * one already holding these bytes is the saved file. Any other image keeps
 * replacing what is at its target.
 */
async function saveImageAt(image, ctx, target, allowedRoots, workspace) {
    const contained = resolveContainedImagePath(target, allowedRoots);
    // Record each attempt before either permission gate. Only commitCursorImage
    // can confirm a destination after the write or a byte-for-byte match.
    // Both keep the staged form of the path, the one Cursor's write named, not
    // its realpath: a symlinked project root (macOS /var) must not change it.
    if (image.attempted)
        image.attempted.path = target;
    if ("error" in contained) {
        trace(`image save: refused path=${JSON.stringify(target)} reason=${contained.error}`);
        throw new Error(`Refusing to save the generated image: ${contained.error}.`);
    }
    // Mirror what OpenCode's own `write` tool does, in the same order: an
    // external-directory gate for targets outside the project, then the `edit`
    // permission. Cursor writes generated images into the project folder, which
    // is under the host cache and therefore *outside* the worktree — exactly the
    // case `assertExternalDirectory` exists for. Asking only for `edit` would
    // quietly skip a boundary the host enforces for every one of its own writes.
    const editPattern = path.relative(realRoot(workspace), contained.path);
    // OpenCode 1.x gives a project with no VCS the worktree "/"; a title
    // relative to it reads as "private/var/…". Use the session directory then.
    const titleRoot = ctx.worktree && ctx.worktree !== "/" ? ctx.worktree : ctx.directory || workspace;
    if (typeof ctx.ask === "function") {
        try {
            if (!isInsideProject(contained.path, workspace, ctx.directory)) {
                const parentDir = path.dirname(contained.path);
                const glob = path.join(parentDir, "*").replaceAll("\\", "/");
                await ctx.ask({
                    permission: "external_directory",
                    patterns: [glob],
                    always: [glob],
                    metadata: { filepath: contained.path, parentDir },
                });
            }
            await ctx.ask({
                permission: "edit",
                patterns: [editPattern],
                always: ["*"],
                metadata: {
                    filepath: contained.path,
                    mime: image.mime,
                    bytes: image.data.length,
                    source: "cursor-generate-image",
                },
            });
        }
        catch (error) {
            const reason = errorMessage(error);
            trace(`image save: permission refused path=${JSON.stringify(contained.path)} reason=${reason}`);
            throw new Error(`${IMAGE_PERMISSION_DENIED_PREFIX} ${reason}`);
        }
    }
    else if (ctx.ask === null) {
        trace(`image save: host cannot prompt; writing after containment ` +
            `path=${JSON.stringify(contained.path)}`);
    }
    else {
        const reason = "this host did not provide a permission prompt for the write";
        trace(`image save: permission refused path=${JSON.stringify(contained.path)} reason=${reason}`);
        throw new Error(`${IMAGE_PERMISSION_DENIED_PREFIX} ${reason}`);
    }
    // Permission may wait on the user. Re-resolve afterward so a directory
    // replaced during that wait cannot redirect the authorized write.
    const current = resolveContainedImagePath(target, allowedRoots);
    if ("error" in current || current.path !== contained.path) {
        throw new Error(`${IMAGE_PERMISSION_DENIED_PREFIX} The image target changed while permission was pending.`);
    }
    // Cursor writes generated images into an `assets/` subdirectory that will not
    // exist on a first generation, so the parent chain is created here — after
    // the permission, so a refusal leaves no directories behind.
    const directory = path.dirname(contained.path);
    let fd;
    let created;
    try {
        fs.mkdirSync(directory, { recursive: true });
        try {
            fd = fs.openSync(contained.path, fs.constants.O_WRONLY | fs.constants.O_CREAT
                | (image.keepExisting ? fs.constants.O_EXCL : fs.constants.O_TRUNC) | (fs.constants.O_NOFOLLOW ?? 0), 0o666);
        }
        catch (error) {
            if (!image.keepExisting || error.code !== "EEXIST")
                throw error;
            if (!imageFileMatches(contained.path, image.data, "confirm")) {
                trace(`image save: name taken by other content path=${JSON.stringify(contained.path)}; choosing another`);
                return "taken";
            }
            trace(`image save: already holds these bytes path=${JSON.stringify(contained.path)}; nothing rewritten`);
            return { path: target, result: savedImageResult(target, titleRoot, image) };
        }
        if (image.keepExisting)
            created = fs.fstatSync(fd, { bigint: true });
        try {
            fs.writeFileSync(fd, image.data);
        }
        finally {
            const owned = fd;
            fd = undefined;
            fs.closeSync(owned);
        }
    }
    catch (error) {
        if (created && created.ino !== 0n) {
            try {
                const current = fs.lstatSync(contained.path, { bigint: true });
                if (current.dev === created.dev && current.ino === created.ino)
                    fs.unlinkSync(contained.path);
            }
            catch { /* Preserve the original failure when cleanup cannot prove ownership. */ }
        }
        // Most often something already occupies a path component (EEXIST/ENOTDIR).
        // Say which path is blocked; the raw errno alone tells the model nothing.
        // Name it as staged, like the attempt and the receipt, not as its realpath.
        const reason = errorMessage(error);
        trace(`image save: write failed path=${JSON.stringify(contained.path)} reason=${reason}`);
        throw new Error(`Could not save the generated image to ${target}: ${withoutSyscallPaths(error, reason)}. `
            + `Check that ${path.dirname(target)} is a writable directory.`);
    }
    finally {
        if (fd !== undefined)
            fs.closeSync(fd);
    }
    trace(`image save: wrote path=${JSON.stringify(contained.path)} ` +
        `bytes=${image.data.length} mime=${image.mime}`);
    return { path: target, result: savedImageResult(target, titleRoot, image) };
}
/**
 * Node's errno text ends with the syscall's paths (`mkdir '<path>'`, `-> '<dest>'`).
 * Those are realpaths here, because the write goes to the contained path; the
 * message names the staged form itself, so drop them and keep code and syscall.
 */
function withoutSyscallPaths(error, reason) {
    const { path: from, dest } = (error ?? {});
    let text = reason;
    if (typeof dest === "string")
        text = text.replace(` -> '${dest}'`, "");
    if (typeof from === "string")
        text = text.replace(` '${from}'`, "");
    return text;
}
/**
 * The saved file as the host tool shows it, in the staged form: relative when
 * it is lexically inside the workspace, else absolute. A path relative to the
 * workspace's realpath would name the realpath, or another file when the
 * workspace path itself goes through a link.
 */
function hostImagePath(savedPath, workspace) {
    const relative = path.relative(path.resolve(workspace), savedPath);
    const inside = relative !== "" && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
    return inside ? relative : savedPath;
}
function savedImageResult(savedPath, workspace, image) {
    // No `attachments`, deliberately. OpenCode gates media-in-tool-result on an
    // allowlist of `model.api.npm` values (@ai-sdk/anthropic, @ai-sdk/openai, …)
    // that no third-party provider can join, so an image attachment is always
    // "extracted to be sent as a separate user message" (message-v2.ts:299-305).
    // That trailing user message makes the next turn stop looking like a tool
    // continuation, so the provider opens a fresh Run and Cursor never receives
    // the write result it is waiting for — observed live: the Run was superseded
    // with pending=1 and a full 1.7 MB rebase was paid. Text only keeps the
    // held-Run contract intact; the file is on disk and Cursor holds the image
    // server-side already.
    const title = hostImagePath(savedPath, workspace);
    trace(`image save: tool title=${JSON.stringify(title)}`);
    return {
        title,
        output: `Saved the generated image to ${savedPath} (${image.data.length} bytes).`,
        bytes: image.data.length,
    };
}
