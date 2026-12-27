import { setTimeout as delay } from "node:timers/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("node:timers/promises", () => ({ setTimeout: vi.fn().mockResolvedValue(undefined) }));

vi.mock("fs/promises", () => ({
  mkdir: vi.fn(),
  rename: vi.fn(),
  rm: vi.fn(),
  writeFile: vi.fn(),
  chmod: vi.fn(),
}));

describe("atomic-json", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("writes JSON with a trailing newline when requested", async () => {
    const fs = await import("fs/promises");
    const { writeJsonAtomic } = await import("../src/lib/atomic-json.js");

    await writeJsonAtomic("/tmp/opencode/state.json", { ok: true }, { trailingNewline: true });

    expect(fs.mkdir).toHaveBeenCalledWith("/tmp/opencode", { recursive: true });
    expect(fs.writeFile).toHaveBeenCalledTimes(1);
    const [tmpPath, content, encoding] = (fs.writeFile as any).mock.calls[0];
    expect(tmpPath).toContain("/tmp/opencode/state.json.tmp-");
    expect(content).toBe('{\n  "ok": true\n}\n');
    expect(encoding).toBe("utf-8");
    expect(fs.rename).toHaveBeenCalledWith(tmpPath, "/tmp/opencode/state.json");
    expect(fs.rm).not.toHaveBeenCalled();
  });

  it("writes raw text without reformatting it", async () => {
    const fs = await import("fs/promises");
    const { writeTextAtomic } = await import("../src/lib/atomic-json.js");
    const content = '{ // comment\n  "plugin": [],\n}\n';

    await writeTextAtomic("/tmp/opencode/opencode.jsonc", content);

    expect(fs.writeFile).toHaveBeenCalledWith(
      expect.stringContaining("opencode.jsonc.tmp-"),
      content,
      "utf-8",
    );
  });

  it("replaces the destination when rename hits a retryable error", async () => {
    const fs = await import("fs/promises");
    const { writeJsonAtomic } = await import("../src/lib/atomic-json.js");
    const renameError = Object.assign(new Error("destination exists"), { code: "EPERM" });

    (fs.rename as any).mockRejectedValueOnce(renameError).mockResolvedValueOnce(undefined);

    await writeJsonAtomic("/tmp/opencode/state.json", { ok: true });

    const [tmpPath] = (fs.writeFile as any).mock.calls[0];
    expect(fs.rm).toHaveBeenCalledWith("/tmp/opencode/state.json", { force: true });
    expect(fs.rename).toHaveBeenNthCalledWith(1, tmpPath, "/tmp/opencode/state.json");
    expect(fs.rename).toHaveBeenNthCalledWith(2, tmpPath, "/tmp/opencode/state.json");
  });

  it("supports restrictive directory and file modes", async () => {
    const fs = await import("fs/promises");
    const { writeTextAtomic } = await import("../src/lib/atomic-json.js");

    await writeTextAtomic("/tmp/opencode/state.json", "{}", {
      directoryMode: 0o700,
      fileMode: 0o600,
    });

    expect(fs.mkdir).toHaveBeenCalledWith("/tmp/opencode", {
      recursive: true,
      mode: 0o700,
    });
    expect(fs.writeFile).toHaveBeenCalledWith(expect.any(String), "{}", {
      encoding: "utf-8",
      mode: 0o600,
    });
  });

  it.each(["EPERM", "EACCES"])(
    "does not remove the destination when the temp write fails with %s",
    async (code) => {
      const fs = await import("fs/promises");
      const { writeTextAtomic } = await import("../src/lib/atomic-json.js");
      const writeError = Object.assign(new Error("temp write denied"), { code });
      (fs.writeFile as any).mockRejectedValueOnce(writeError);

      await expect(writeTextAtomic("/tmp/opencode/state.json", "{}")).rejects.toThrow(
        "temp write denied",
      );

      const [tmpPath] = (fs.writeFile as any).mock.calls[0];
      expect(fs.rm).toHaveBeenCalledWith(tmpPath, { force: true });
      expect(fs.rm).not.toHaveBeenCalledWith("/tmp/opencode/state.json", { force: true });
      expect(fs.rename).not.toHaveBeenCalled();
    },
  );

  it("cleans up the temp file when writing fails", async () => {
    const fs = await import("fs/promises");
    const { writeTextAtomic } = await import("../src/lib/atomic-json.js");
    (fs.writeFile as any).mockRejectedValueOnce(new Error("disk full"));

    await expect(writeTextAtomic("/tmp/opencode/state.json", "{}")).rejects.toThrow("disk full");

    const [tmpPath] = (fs.writeFile as any).mock.calls[0];
    expect(fs.rm).toHaveBeenCalledWith(tmpPath, { force: true });
    expect(fs.rename).not.toHaveBeenCalled();
  });

  it("cleans up the temp file when rename fails with a non-retryable error", async () => {
    const fs = await import("fs/promises");
    const { writeJsonAtomic } = await import("../src/lib/atomic-json.js");
    const renameError = Object.assign(new Error("cross-device link"), { code: "EXDEV" });

    (fs.rename as any).mockRejectedValueOnce(renameError);

    await expect(writeJsonAtomic("/tmp/opencode/state.json", { ok: true })).rejects.toThrow(
      "cross-device link",
    );

    const [tmpPath] = (fs.writeFile as any).mock.calls[0];
    expect(fs.rm).toHaveBeenCalledWith(tmpPath, { force: true });
    expect(fs.rename).toHaveBeenCalledTimes(1);
  });

  describe("configuration renames", () => {
    const platform = process.platform;
    const path = "/tmp/opencode/opencode.json";
    const transient = ["EPERM", "EACCES", "EBUSY"];

    afterEach(async () => {
      Object.defineProperty(process, "platform", { value: platform });
      const fs = await import("fs/promises");
      vi.mocked(fs.rename).mockReset();
    });

    it.each(transient)("rechecks before every Windows retry after %s", async (code) => {
      const fs = await import("fs/promises");
      const { writeTextAtomic } = await import("../src/lib/atomic-json.js");
      Object.defineProperty(process, "platform", { value: "win32" });
      const error = Object.assign(new Error("busy"), { code });
      vi.mocked(fs.rename)
        .mockRejectedValueOnce(error)
        .mockRejectedValueOnce(error)
        .mockResolvedValueOnce(undefined);
      const beforeCommit = vi.fn(async () => {
        expect(fs.rename).toHaveBeenCalledTimes(vi.mocked(delay).mock.calls.length);
      });

      await writeTextAtomic(path, "{}", { policy: "configuration", beforeCommit });

      const [tmp] = vi.mocked(fs.writeFile).mock.calls[0]!;
      expect(vi.mocked(fs.rename).mock.calls).toEqual([
        [tmp, path],
        [tmp, path],
        [tmp, path],
      ]);
      expect(beforeCommit).toHaveBeenCalledTimes(3);
      expect(delay).toHaveBeenCalledTimes(2);
      expect(fs.rm).not.toHaveBeenCalled();
    });

    it("aborts if configuration changed during Windows backoff", async () => {
      const fs = await import("fs/promises");
      const { writeTextAtomic } = await import("../src/lib/atomic-json.js");
      Object.defineProperty(process, "platform", { value: "win32" });
      vi.mocked(fs.rename).mockRejectedValueOnce({ code: "EPERM" });
      const changed = Object.assign(new Error("changed"), { code: "EACCES" });
      const beforeCommit = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(changed);

      await expect(
        writeTextAtomic(path, "{}", { policy: "configuration", beforeCommit }),
      ).rejects.toBe(changed);

      expect(beforeCommit).toHaveBeenCalledTimes(2);
      expect(delay).toHaveBeenCalledTimes(1);
      expect(fs.rename).toHaveBeenCalledTimes(1);
      expect(fs.rm).toHaveBeenCalledExactlyOnceWith(vi.mocked(fs.writeFile).mock.calls[0]![0], {
        force: true,
      });
    });

    it.each([
      ...transient.map((code) => ({ code, os: "win32", attempts: 4 })),
      ...["EEXIST", "ENOTEMPTY", "EXDEV"].map((code) => ({ code, os: "win32", attempts: 1 })),
      ...[...transient, "EEXIST", "ENOTEMPTY"].map((code) => ({ code, os: "linux", attempts: 1 })),
    ])(
      "does not delete the destination when configuration rename fails with $code on $os",
      async ({ code, os, attempts }) => {
        const fs = await import("fs/promises");
        const { writeJsonAtomic } = await import("../src/lib/atomic-json.js");
        Object.defineProperty(process, "platform", { value: os });
        const renameError = Object.assign(new Error("rename denied"), { code });
        vi.mocked(fs.rename).mockRejectedValue(renameError);

        await expect(writeJsonAtomic(path, { ok: true }, { policy: "configuration" })).rejects.toBe(
          renameError,
        );

        expect(fs.rm).toHaveBeenCalledExactlyOnceWith(vi.mocked(fs.writeFile).mock.calls[0]![0], {
          force: true,
        });
        expect(fs.rename).toHaveBeenCalledTimes(attempts);
        expect(delay).toHaveBeenCalledTimes(attempts - 1);
        expect(fs.chmod).not.toHaveBeenCalled();
      },
    );
  });

  it("applies configuration fileMode with chmod", async () => {
    const fs = await import("fs/promises");
    const { writeTextAtomic } = await import("../src/lib/atomic-json.js");

    await writeTextAtomic("/tmp/opencode/opencode.json", "{}\n", {
      policy: "configuration",
      directoryMode: 0o700,
      fileMode: 0o600,
    });

    expect(fs.mkdir).toHaveBeenCalledWith("/tmp/opencode", {
      recursive: true,
      mode: 0o700,
    });
    if (process.platform !== "win32") {
      expect(fs.chmod).toHaveBeenCalledWith(expect.stringContaining("opencode.json.tmp-"), 0o600);
    } else {
      expect(fs.chmod).not.toHaveBeenCalled();
    }
    expect(fs.rm).not.toHaveBeenCalled();
  });
});
