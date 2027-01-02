import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { QuotaSnapshot } from "../src/core/types.js";
import { createSessionCache } from "../src/rune/session-cache.js";
import { SETTINGS_SCHEMA } from "../src/settings/schema.js";
import { columnsOf } from "../src/view/columns.js";
import { providerSnapshot, quotaRow } from "./helpers/fake-answers.js";
import {
  answer,
  changed,
  first,
  host,
  keyed,
  named,
  nodes,
  props,
  settle,
  tracks,
  type Tree,
} from "./helpers/rune-host.js";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const savedChat = { ...first, providerId: "openai", modelId: "gpt-test" };
const otherChat = { ...savedChat, id: "b" };
function cacheable(label: string, revision = 1, generation = 0): QuotaSnapshot {
  const snapshot = answer(label, revision, { "sidebar.sessionTokens": true });
  snapshot.providers[0].okAtMs = snapshot.generatedAtMs;
  return {
    ...snapshot,
    sessionID: savedChat.id,
    generation,
    previewModel: { providerID: savedChat.providerId, id: savedChat.modelId },
  };
}

describe("shipped Rune window in a restricted VM", () => {
  it("registers native controls, opens status, and refreshes only the scoped local RPC", async () => {
    const h = host();
    expect(h.calls[0]).toMatchObject({
      id: "slkiser.opencode-quota",
      method: "snapshot",
      input: { sessionID: "a" },
      options: { server: "local", directory: "/one", timeout: 60 },
    });
    expect(h.bottom.at).toBe("window.bottom");
    expect(h.commands.quota.title).toBe("Quota");
    h.commands.quota.run();
    expect(h.open).toHaveBeenCalledWith("quota");
    expect(JSON.stringify(h.status())).toContain("Asking the server");
    h.calls[0].finish(answer("Orchid", 1, { "colors.good": "#112233" }));
    await settle();
    expect(vi.getTimerCount()).toBe(2);
    expect(JSON.stringify(h.status())).toContain("Orchid");
    expect(JSON.stringify(h.render())).toContain("#112233");
    expect(h.title.show()?.label).toContain("Orchid");
    expect(h.composer.show(props)?.label).toContain("74%");
    expect(JSON.stringify(h.strip())).toContain("Orchid");
    named(h.status(), "Refresh").onPress!();
    h.commands.refresh.run();
    expect(h.calls).toHaveLength(2);
    expect(h.calls[1]).toMatchObject({
      method: "refresh",
      input: { reason: "manual", sessionID: "a" },
      options: { server: "local", directory: "/one", timeout: 60 },
    });
    h.calls[1].finish(answer("Updated", 2));
    await settle();
    expect(JSON.stringify(h.status())).toContain("Updated");
    h.dispose();
  });

  it("opens Limits from strip, panel and pills without treating a press event as a usage tab", async () => {
    const h = await loaded(answer("Orchid"));
    const event = { type: "press", ...props };
    const strip = nodes(h.strip()).find((node) => node.help?.includes("Orchid"))!;
    const actions: ((press: typeof event) => void)[] = [
      strip.onPress!,
      named(h.render()!, "Limits").onPress!,
      h.title.run,
      h.composer.run,
      h.commands.quota.run,
    ];
    for (const run of actions) {
      run(event);
      const dialog = h.status();
      expect(keyed(dialog, "view.limits").pressed).toBe(true);
      expect(JSON.stringify(dialog)).not.toContain("[object Object]");
      expect(h.calls.map((call) => call.method)).toEqual(["snapshot"]);
    }
    expect(h.open).toHaveBeenCalledTimes(actions.length);
    h.dispose();
  });

  it("renders local window.bottom slot keys and rejects remote keys even for matching sessions", async () => {
    const h = host();
    h.calls[0].finish(answer("Local"));
    await settle();
    for (const server of ["sidecar", "local"]) {
      expect(JSON.stringify(h.strip({ server, ...props }))).toContain("Local");
    }
    for (const server of ["http://remote:4096", "https://remote:4096", "ssh:other"]) {
      expect(h.strip({ server, ...props })).toBeNull();
    }
    expect(h.strip({ server: "sidecar", ...props, directory: "/other" })).toBeNull();
    h.dispose();
  });

  it("previews only a revisited chat's own quota for up to 500 ms and always shows its reply", async () => {
    const h = host(savedChat);
    h.call("snapshot").finish(cacheable("Previous check"));
    await settle();
    h.route(otherChat);
    expect(h.composer.show({ ...props, sessionId: otherChat.id })?.label).toBe("Quota…");
    h.call("snapshot").finish({ ...answer("Other chat"), sessionID: otherChat.id, generation: 0 });
    await settle();
    const titlebar = h.title.show();
    expect(titlebar?.label).toContain("Other chat");
    h.route(savedChat);
    const reply = h.call("snapshot");
    expect(reply.input).toEqual({ sessionID: savedChat.id });
    expect(JSON.stringify(h.render())).toContain("Previous check");
    expect(JSON.stringify(h.render())).not.toContain("1.20K");
    expect(JSON.stringify(h.strip())).toContain("Previous check");
    expect(h.composer.show(props)?.label).toContain("Previous check");
    expect(h.title.show()).toEqual(titlebar);
    expect(JSON.stringify(h.status())).not.toContain("Previous check");
    await vi.advanceTimersByTimeAsync(499);
    expect(JSON.stringify(h.render())).toContain("Previous check");
    await vi.advanceTimersByTimeAsync(1);
    expect(JSON.stringify(h.render())).toContain("Asking the server");
    expect(h.composer.show(props)?.label).toBe("Quota…");
    expect(JSON.stringify(h.strip())).toContain("Asking the server");
    expect(h.title.show()).toEqual(titlebar);
    reply.finish({
      ...answer("Uncacheable live reply", 2),
      sessionID: savedChat.id,
      generation: 0,
    });
    await settle();
    expect(JSON.stringify(h.render())).toContain("Uncacheable live reply");
    expect(h.composer.show(props)?.title).toContain("Uncacheable live reply");
    h.route(otherChat);
    h.route(savedChat);
    expect(JSON.stringify(h.render())).toContain("Asking the server");
    h.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    ["model", { ...savedChat, modelId: "other-model" }],
    ["directory", { ...savedChat, directory: "/different" }],
    ["server", { ...savedChat, serverId: "ssh:other" }],
  ])("does not preview a route with a different %s", async (_what, destination) => {
    const h = host(savedChat);
    h.call("snapshot").finish(cacheable("Previous check"));
    await settle();
    h.route(otherChat);
    h.route(destination);
    const slot = { ...props, directory: destination.directory, server: destination.serverId };
    expect(JSON.stringify(h.render(slot))).toContain("Asking the server");
    if (destination.serverId === savedChat.serverId)
      expect(h.composer.show(slot)?.label).toBe("Quota…");
    else expect(h.composer.show(slot)).toBeNull();
    h.dispose();
  });

  it.each(["chat", "folder"])("evicts previews on a newer %s change", async (scope) => {
    const h = host(savedChat);
    h.call("snapshot").finish(cacheable("Previous check"));
    await settle();
    h.route({ ...otherChat, directory: "/other" });
    const snapshot = cacheable("Updated", 2);
    if (scope === "folder") delete snapshot.sessionID;
    h.emit(changed, { snapshot }, { directory: savedChat.directory });
    h.route(savedChat);
    expect(h.composer.show(props)?.label).toBe("Quota…");
    h.dispose();
  });

  it.each([{ sessionID: savedChat.id }, { data: { sessionID: savedChat.id } }])(
    "invalidates a preview on model selection %j",
    async (payload) => {
      const h = host(savedChat);
      h.call("snapshot").finish(cacheable("Previous check"));
      await settle();
      h.route(otherChat);
      h.emit("session.model.selected", payload);
      h.route(savedChat);
      expect(h.composer.show(props)?.label).toBe("Quota…");
      h.dispose();
    },
  );

  it("rejects nonfinite revisions without blocking later direct replies", () => {
    const cache = createSessionCache(vi.fn());
    const { directory } = savedChat;
    cache.capture(directory)(cacheable("Invalid", NaN));
    expect(cache.preview(savedChat)).toBeUndefined();
    cache.capture(directory)(cacheable("First"));
    cache.observe(directory, cacheable("Invalid", Infinity));
    cache.capture(directory)(cacheable("Second", 2));
    expect(cache.preview(savedChat)?.snapshot.revision).toBe(2);
  });

  it("does not retire a confirmed server based on a change event", () => {
    const invalidate = vi.fn();
    const cache = createSessionCache(invalidate);
    const { directory } = savedChat;
    cache.capture(directory)(cacheable("First"));
    cache.observe(directory, { ...cacheable("Unknown"), serverId: "unknown" });
    expect(invalidate).toHaveBeenCalledOnce();
    expect(cache.preview(savedChat)).toBeUndefined();
    cache.capture(directory)(cacheable("Second", 2));
    expect(cache.preview(savedChat)?.snapshot.revision).toBe(2);
  });

  it("rejects incomplete model identities at capture and preview time", () => {
    const cache = createSessionCache(vi.fn());
    const { directory } = savedChat;
    const snapshot = cacheable("Invalid");
    snapshot.previewModel!.providerID = "";
    cache.capture(directory)(snapshot);
    snapshot.previewModel!.providerID = savedChat.providerId;
    expect(cache.preview(savedChat)).toBeUndefined();
    cache.capture(directory)(snapshot);
    expect(cache.preview(savedChat)).toBeDefined();
    snapshot.previewModel!.id = "";
    expect(cache.preview({ ...savedChat, modelId: "" })).toBeUndefined();
  });

  it("uses a live result without a preview marker even before the preview expires", async () => {
    const h = host(savedChat);
    h.call("snapshot").finish(cacheable("Previous check"));
    await settle();
    const timers = vi.getTimerCount();
    h.route(otherChat);
    h.route(savedChat);
    expect(h.composer.show(props)?.title).toContain("Previous check");
    const live = answer("Current model", 2, { "words.onlyCurrentModel": true });
    h.call("snapshot").finish({ ...live, generation: 0, sessionID: savedChat.id });
    await settle();
    expect(vi.getTimerCount()).toBe(timers);
    expect(JSON.stringify(h.strip())).toContain("Current model");
    expect(h.composer.show(props)?.title).toContain("Current model");
    h.dispose();
  });

  it("ends a preview at the server's reset deadline even if 500 ms have not passed", async () => {
    const h = host(savedChat);
    const snapshot = cacheable("Before reset");
    snapshot.providers[0].rows[0].resetsAt = new Date(Date.now() + 200).toISOString();
    h.call("snapshot").finish(snapshot);
    await settle();
    h.route(otherChat);
    h.route(savedChat);
    expect(h.composer.show(props)?.title).toContain("Before reset");
    await vi.advanceTimersByTimeAsync(200);
    expect(h.composer.show(props)?.label).toBe("Quota…");
    expect(JSON.stringify(h.render())).toContain("Asking the server");
    h.dispose();
  });

  it("holds the current-model indicators if the cached snapshot has no quota for them", async () => {
    const h = host(savedChat);
    const withoutModelQuota = cacheable("Other model's quota");
    withoutModelQuota.settings!.values["words.onlyCurrentModel"] = true;
    withoutModelQuota.currentModelProviderIds = [];
    h.call("snapshot").finish(withoutModelQuota);
    await settle();

    h.route(otherChat);
    h.call("snapshot").finish({ ...answer("Other chat"), sessionID: otherChat.id, generation: 0 });
    await settle();
    const height = h.strip({ ...props, sessionId: otherChat.id })?.h;
    expect(height).toBeGreaterThan(0);

    h.route(savedChat);
    expect(JSON.stringify(h.render())).not.toContain("Asking the server");
    expect(h.composer.show(props)?.label).toBe("Quota…");
    expect(h.strip()?.h).toBe(height);
    expect(JSON.stringify(h.strip())).toContain("Asking the server");
    h.call("snapshot").finish({ ...withoutModelQuota, revision: 2 });
    await settle();
    expect(h.composer.show(props)).toBeNull();
    expect(h.strip()).toBeNull();
    h.dispose();
  });

  it("evicts an inactive folder's preview on a replacement server announcement without a model", async () => {
    const h = host(savedChat);
    h.call("snapshot").finish(cacheable("Old server"));
    await settle();
    h.route({ ...otherChat, directory: "/other" });
    h.emit(changed, {
      snapshot: { ...answer("Replacement"), serverId: "replacement" },
      eventLocation: { directory: "/one" },
    });
    h.route(savedChat);
    expect(h.composer.show(props)?.label).toBe("Quota…");
    h.call("snapshot").finish(cacheable("Late old server", 10));
    await settle();
    h.route(otherChat);
    h.route(savedChat);
    expect(h.composer.show(props)?.label).toBe("Quota…");
    h.dispose();
  });

  it.each(["credential.updated", "credential.switched"])(
    "does not seed a new preview from a request overtaken by %s",
    async (event) => {
      const h = host(savedChat);
      h.call("snapshot").finish(cacheable("First login"));
      await settle();
      h.route(otherChat);
      h.route(savedChat);
      expect(h.composer.show(props)?.title).toContain("First login");
      h.emit(event, {});
      expect(h.composer.show(props)?.label).toBe("Quota…");
      h.call("snapshot").finish(cacheable("Old pending reply", 2));
      await settle();
      h.route(otherChat);
      h.route(savedChat);
      expect(h.composer.show(props)?.label).toBe("Quota…");
      // A call started after the event can still reach the old generation.
      h.call("snapshot").finish(cacheable("Old store generation", 3));
      await settle();
      h.route(otherChat);
      h.route(savedChat);
      expect(h.composer.show(props)?.label).toBe("Quota…");
      h.call("snapshot").finish(cacheable("New login", 4, 1));
      await settle();
      h.route(otherChat);
      h.route(savedChat);
      expect(h.composer.show(props)?.title).toContain("New login");
      h.dispose();
    },
  );

  it("shows the Home strip for selected projects and drafts without sending their directory", async () => {
    const h = host(null);
    h.calls[0].finish(answer("Home", 1, { "statusLine.home": true }));
    await settle();
    expect(h.calls[0].options).toEqual({ server: "local", timeout: 60 });
    expect(JSON.stringify(h.strip({ server: "sidecar", directory: "/selected" }))).toContain(
      "Home",
    );
    expect(h.strip({ server: "http://remote:4096", directory: "/selected" })).toBeNull();
    expect(h.strip({ server: "sidecar", ...props })).toBeNull();
    h.dispose();
  });

  it("follows a remote session's server for quota, surfaces and events", async () => {
    const remote = "ssh:remote";
    const session = { ...first, serverId: remote, directory: "/private" };
    const remoteProps = { sessionId: "a", directory: "/private", server: remote };
    const h = host(session, remote);
    expect(h.calls[0]).toMatchObject({
      method: "snapshot",
      input: { sessionID: "a" },
      options: { server: remote, directory: "/private", timeout: 60 },
    });
    const snapshot = { ...answer("Remote"), sessionID: "a" };
    snapshot.providers.push(
      providerSnapshot(
        "xai",
        "Grok",
        [quotaRow("xai.week", { label: "Weekly", window: "week", percentRemaining: 61 })],
        { checkedAtMs: Date.now() },
      ),
    );
    expect(h.strip(remoteProps)).toBeNull();
    h.calls[0].finish(snapshot);
    await settle();
    for (const surface of [
      h.render(remoteProps),
      h.status(),
      h.strip(remoteProps),
      h.composer.show(remoteProps),
      h.title.show(),
    ]) {
      expect(JSON.stringify(surface)).toContain("Remote");
    }
    for (const surface of [h.render(remoteProps), h.status(), h.strip(remoteProps)]) {
      expect(JSON.stringify(surface)).toContain("Grok");
    }
    expect(h.panel.enabled("a")).toBe(true);
    for (const server of ["local", "sidecar", "ssh:other"]) {
      expect(h.strip({ ...remoteProps, server })).toBeNull();
    }
    expect(h.strip({ ...remoteProps, directory: "/other" })).toBeNull();
    const wrong = { ...answer("Wrong", 99), sessionID: "a" };
    h.emit(
      changed,
      { snapshot: wrong, eventLocation: { directory: "/private" } },
      { serverId: "local", directory: "/private" },
    );
    expect(JSON.stringify(h.status())).not.toContain("Wrong");
    const updated = { ...answer("Updated", 2), sessionID: "a" };
    h.emit(
      changed,
      { snapshot: updated, eventLocation: { directory: "/private" } },
      { serverId: remote, directory: "/private" },
    );
    expect(JSON.stringify(h.status())).toContain("Updated");
    named(h.status(), "Refresh").onPress!();
    expect(h.calls[1]).toMatchObject({
      method: "refresh",
      input: { reason: "manual", sessionID: "a" },
      options: { server: remote, directory: "/private", timeout: 60 },
    });
    h.calls[1].finish({ ...answer("Refreshed", 3), sessionID: "a" });
    await settle();
    expect(h.title.show()?.label).toContain("Refreshed");
    h.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("follows a remote Home draft's server and composer directory", async () => {
    const remote = "http://remote:4096";
    const h = host(null, remote, "/private/draft");
    expect(h.calls[0]).toMatchObject({
      method: "snapshot",
      input: {},
      options: { server: remote, directory: "/private/draft", timeout: 60 },
    });
    h.calls[0].finish(answer("Remote Home", 1, { "statusLine.home": true }));
    await settle();
    const homeProps = { server: remote, directory: "/private/draft" };
    expect(JSON.stringify(h.strip(homeProps))).toContain("Remote Home");
    expect(h.strip({ server: "sidecar" })).toBeNull();
    expect(h.strip({ server: "local" })).toBeNull();
    h.dispose();
  });

  it("follows the selected server on Home when it changes", async () => {
    const remote = "ssh:remote";
    const localHome = { server: "local", directory: "/draft" };
    const remoteHome = { server: remote, directory: "/private/draft" };
    const h = host(null, "local", "/draft");
    expect(h.calls[0]).toMatchObject({
      method: "snapshot",
      input: {},
      options: { server: "local", directory: "/draft", timeout: 60 },
    });
    h.calls[0].finish(answer("Local Home", 1, { "statusLine.home": true }));
    await settle();
    expect(JSON.stringify(h.strip(localHome))).toContain("Local Home");
    h.select(remote, "/private/draft");
    expect(h.calls[1]).toMatchObject({
      method: "snapshot",
      input: {},
      options: { server: remote, directory: "/private/draft", timeout: 60 },
    });
    expect(h.strip(localHome)).toBeNull();
    expect(h.strip(remoteHome)).toBeNull();
    h.calls[1].finish(answer("Remote Home", 1, { "statusLine.home": true }));
    await settle();
    const shownRemote = JSON.stringify(h.strip(remoteHome));
    expect(shownRemote).toContain("Remote Home");
    expect(shownRemote).not.toContain("Local Home");
    h.select("local", "/draft");
    expect(h.calls[2]).toMatchObject({
      method: "snapshot",
      input: {},
      options: { server: "local", directory: "/draft", timeout: 60 },
    });
    expect(h.strip(localHome)).toBeNull();
    expect(h.strip(remoteHome)).toBeNull();
    h.calls[2].finish(answer("Local restored", 2, { "statusLine.home": true }));
    await settle();
    expect(JSON.stringify(h.strip(localHome))).toContain("Local restored");
    h.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("clears a remote session's figures on disconnect and restores them on reconnect", async () => {
    const remote = "ssh:remote";
    const session = { ...first, serverId: remote, directory: "/private" };
    const remoteProps = { sessionId: "a", directory: "/private", server: remote };
    const h = host(session, remote);
    h.calls[0].finish({ ...answer("Remote"), sessionID: "a" });
    await settle();
    expect(h.title.show()?.label).toContain("Remote");
    expect(JSON.stringify(h.strip(remoteProps))).toContain("Remote");
    h.connected.emit(false);
    await settle();
    expect(h.title.show()).toBeNull();
    expect(h.composer.show(remoteProps)).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
    for (const surface of [h.render(remoteProps), h.status(), h.strip(remoteProps)]) {
      expect(JSON.stringify(surface)).toContain("server is offline");
      expect(JSON.stringify(surface)).not.toContain("Remote");
    }
    expect(h.calls).toHaveLength(1);
    // Refresh in the unavailable dialog retries with a fresh watch instead of calling the stopped client.
    named(h.status(), "Refresh").onPress!();
    expect(h.calls).toHaveLength(2);
    expect(h.calls[1]).toMatchObject({
      method: "snapshot",
      input: { sessionID: "a" },
      options: { server: remote, directory: "/private", timeout: 60 },
    });
    h.calls[1].fail({ type: "rpc.unavailable" });
    await settle();
    h.connected.emit(true);
    await settle();
    expect(h.calls).toHaveLength(3);
    expect(h.calls[2]).toMatchObject({
      method: "snapshot",
      input: { sessionID: "a" },
      options: { server: remote, directory: "/private", timeout: 60 },
    });
    h.calls[2].finish({ ...answer("Restored", 2), sessionID: "a" });
    await settle();
    expect(h.title.show()?.label).toContain("Restored");
    expect(JSON.stringify(h.strip(remoteProps))).toContain("Restored");
    h.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("clears the previous server's figures when switching between local and remote sessions", async () => {
    const remote = "ssh:remote";
    const remoteSession = { ...first, serverId: remote, directory: "/private" };
    const remoteProps = { sessionId: "a", directory: "/private", server: remote };
    const h = host();
    h.calls[0].finish(answer("Local"));
    await settle();
    expect(JSON.stringify(h.strip(props))).toContain("Local");
    expect(h.title.show()?.label).toContain("Local");
    h.route(remoteSession, () => {
      expect(h.title.show()).toBeNull();
      expect(h.strip(remoteProps)).toBeNull();
      expect(h.composer.show(remoteProps)).toBeNull();
    });
    expect(h.calls[1]).toMatchObject({
      method: "snapshot",
      input: { sessionID: "a" },
      options: { server: remote, directory: "/private", timeout: 60 },
    });
    expect(h.title.show()).toBeNull();
    expect(h.composer.show(remoteProps)).toBeNull();
    expect(h.strip(remoteProps)).toBeNull();
    for (const surface of [h.render(remoteProps), h.status()]) {
      expect(JSON.stringify(surface)).toContain("Asking the server");
      expect(JSON.stringify(surface)).not.toContain("Local");
    }
    h.emit(
      changed,
      { snapshot: answer("Local late", 5), eventLocation: { directory: "/one" } },
      { serverId: "local", directory: "/one" },
    );
    expect(JSON.stringify(h.status())).not.toContain("Local late");
    h.calls[1].finish({ ...answer("Remote"), sessionID: "a" });
    await settle();
    for (const surface of [
      h.render(remoteProps),
      h.status(),
      h.strip(remoteProps),
      h.composer.show(remoteProps),
      h.title.show(),
    ]) {
      expect(JSON.stringify(surface)).toContain("Remote");
      expect(JSON.stringify(surface)).not.toContain("Local");
    }
    h.route(first, () => {
      expect(h.title.show()).toBeNull();
    });
    expect(h.calls[2]).toMatchObject({
      method: "snapshot",
      input: { sessionID: "a" },
      options: { server: "local", directory: "/one", timeout: 60 },
    });
    expect(h.title.show()).toBeNull();
    expect(h.composer.show(props)).toBeNull();
    expect(h.strip(props)).toBeNull();
    for (const surface of [h.render(props), h.status()]) {
      expect(JSON.stringify(surface)).toContain("Asking the server");
      expect(JSON.stringify(surface)).not.toContain("Remote");
    }
    h.calls[2].finish(answer("Local again", 2));
    await settle();
    expect(JSON.stringify(h.strip(props))).toContain("Local again");
    expect(h.title.show()?.label).toContain("Local again");
    h.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("shows no titlebar pill before the first snapshot", () => {
    const h = host();
    expect(h.title.show()).toBeNull();
    h.dispose();
  });

  it.each([null, { ...first, id: "b" }])(
    "hides the titlebar pill when a same-folder load fails for %j",
    async (route) => {
      const h = host();
      h.calls[0].finish(answer("Orchid"));
      await settle();
      const pill = h.title.show();
      expect(pill?.label).toContain("Orchid");
      h.route(route, () => {
        expect(h.title.show()).toBe(pill);
      });
      expect(h.title.show()).toEqual(pill);
      h.call("snapshot").fail("disconnected");
      await settle();
      expect(h.title.show()).toBeNull();
      h.route({ ...first, id: "c" });
      expect(h.title.show()).toBeNull();
      h.dispose();
    },
  );

  it.each(["disabled", "empty", "offline"])(
    "forgets the titlebar pill after it goes %s",
    async (reason) => {
      const h = host();
      h.calls[0].finish(answer("Orchid"));
      await settle();
      expect(h.title.show()?.label).toContain("Orchid");
      if (reason === "offline") {
        h.connected.emit(false);
        expect(h.title.show()).toBeNull();
        h.connected.emit(true);
      } else {
        h.route({ ...first, id: "b" });
        const next = answer("Pear", 2, { "collapsed.show": reason !== "disabled" });
        if (reason === "empty") next.providers = [];
        h.call("snapshot").finish({ ...next, sessionID: "b" });
        await settle();
        expect(h.title.show()).toBeNull();
        h.route({ ...first, id: "c", directory: "/two" });
      }
      expect(h.title.show()).toBeNull();
      h.dispose();
    },
  );

  it.each(["error", "disabled", "empty"])(
    "forgets the pill when leaving a %s screen before the titlebar renders",
    async (reason) => {
      const h = host();
      h.calls[0].finish(answer("Orchid"));
      await settle();
      expect(h.title.show()?.label).toContain("Orchid");
      h.route({ ...first, id: "b" });
      if (reason === "error") h.call("snapshot").fail("disconnected");
      else {
        const next = answer("Pear", 2, { "collapsed.show": reason !== "disabled" });
        if (reason === "empty") next.providers = [];
        h.call("snapshot").finish({ ...next, sessionID: "b" });
      }
      await settle();
      h.route({ ...first, id: "c", directory: "/two" });
      expect(h.title.show()).toBeNull();
      h.dispose();
    },
  );

  it("drops the previous session's pending settings once a remote snapshot arrives", async () => {
    const session = { ...first, serverId: "ssh:remote" };
    const h = host(session, session.serverId);
    h.calls[0].finish(answer("Orchid", 1, { "sidebar.show": false }));
    await settle();
    h.route({ ...session, id: "b" });
    expect(h.panel.enabled("b")).toBe(false);
    h.call("snapshot").finish({ ...answer("Pear", 2), sessionID: "b" });
    await settle();
    expect(h.panel.enabled("b")).toBe(true);
    expect(h.title.show()?.label).toContain("Pear");
    h.connected.emit(false);
    expect(h.title.show()).toBeNull();
    expect(h.panel.enabled("b")).toBe(true);
    h.connected.emit(true);
    expect(h.title.show()).toBeNull();
    h.dispose();
  });

  it("uses saved settings while the next session loads after an unsaved preview", async () => {
    const h = await studio();
    keyed(h.page(), "sidebar.show").onChange!({ checked: false });
    expect(h.panel.enabled(first.id)).toBe(false);
    h.route({ ...first, id: "b" });
    expect(h.panel.enabled("b")).toBe(true);
    h.dispose();
  });

  it("holds the titlebar but clears the previous session's composer model", async () => {
    const initial = {
      ...answer("Orchid", 1, { "words.onlyCurrentModel": true }),
      sessionID: first.id,
      sessionTokens: { input: 987000, cachedInput: 0, output: 123000 },
      currentModelProviderIds: ["openai"],
    };
    initial.providers.push(
      providerSnapshot(
        "xai",
        "GrokOther",
        [quotaRow("xai.week", { label: "Weekly", window: "week", percentRemaining: 50 })],
        { checkedAtMs: Date.now() },
      ),
    );
    const h = host();
    h.calls[0].finish(initial);
    await settle();
    const next = { sessionId: "b", directory: first.directory };
    const title = h.title.show();
    const composer = h.composer.show(props);
    expect(title?.label).toContain("Orchid");
    expect(title?.label).not.toContain("GrokOther");
    expect(composer?.label).toContain("74%");
    expect(JSON.stringify(h.render(props))).toContain("987K in");

    h.route({ ...first, id: next.sessionId }, () => {
      expect(h.title.show()).toBe(title);
    });
    for (const _tick of [0, 1]) {
      expect(h.title.show()).toEqual(title);
      expect(h.composer.show(next)?.label).toBe("Quota…");
      expect(h.panel.enabled(next.sessionId)).toBe(true);
      expect(JSON.stringify(h.render(next))).not.toContain("987K in");
      await settle();
    }

    h.call("snapshot").finish({ ...answer("Pear", 2), sessionID: next.sessionId });
    await settle();
    expect(h.composer.show(next)?.title).toContain("Pear");
    expect(h.title.show()?.label).toContain("Pear");
    expect(h.title.show()?.label).not.toContain("Orchid");

    // A different folder holds the last pill unchanged until its own label arrives.
    const pearPill = h.title.show();
    h.route({ ...first, id: "c", directory: "/two" });
    expect(h.title.show()).toEqual(pearPill);
    h.call("snapshot").finish({ ...answer("Plum", 1), sessionID: "c" });
    await settle();
    expect(h.title.show()?.label).toContain("Plum");
    h.dispose();
  });

  it("does not flip a disabled panel icon on from default settings between sessions", async () => {
    const h = host();
    h.calls[0].finish(answer("Orchid", 1, { "sidebar.show": false, "collapsed.show": true }));
    await settle();
    expect(h.panel.enabled(first.id)).toBe(false);
    expect(h.title.show()?.label).toContain("Orchid");

    h.route({ ...first, id: "b" });
    expect(h.panel.enabled("b")).toBe(false);
    expect(h.title.show()).not.toBeNull();
    await settle();
    expect(h.panel.enabled("b")).toBe(false);

    h.call("snapshot").finish({
      ...answer("Orchid", 2, { "sidebar.show": false }),
      sessionID: "b",
    });
    await settle();
    expect(h.panel.enabled("b")).toBe(false);
    h.dispose();
  });

  it("keeps a warning icon while the next folder loads", async () => {
    const h = host();
    h.calls[0].finish({
      ...answer("Tight", 1),
      providers: [
        providerSnapshot(
          "openai",
          "Tight",
          [quotaRow("openai.week", { label: "Weekly", window: "week", percentRemaining: 4 })],
          { checkedAtMs: Date.now() },
        ),
      ],
    });
    await settle();
    const pill = h.title.show();
    expect(pill?.icon).toBe("warning");

    h.route({ ...first, id: "b", directory: "/two" });
    expect(h.title.show()).toEqual(pill);
    h.call("snapshot").finish({ ...answer("Plenty", 1), sessionID: "b" });
    await settle();
    expect(h.title.show()?.icon).toBe("window-analytics");
    expect(h.title.show()?.label).toContain("Plenty");
    h.dispose();
  });

  it("isolates the same folder path on two servers and ignores events from the other", async () => {
    const remote = "ssh:remote";
    const remoteSession = { ...first, serverId: remote };
    const remoteProps = { sessionId: "a", directory: "/one", server: remote };
    const h = host();
    h.calls[0].finish(answer("Local one"));
    await settle();
    h.route(remoteSession);
    expect(h.calls[1]).toMatchObject({
      method: "snapshot",
      options: { server: remote, directory: "/one", timeout: 60 },
    });
    h.calls[1].finish({ ...answer("Remote one"), sessionID: "a" });
    await settle();
    expect(JSON.stringify(h.strip(remoteProps))).toContain("Remote one");
    const remoteUpdate = { ...answer("Remote event", 2), sessionID: "a" };
    h.emit(
      changed,
      { snapshot: remoteUpdate, eventLocation: { directory: "/one" } },
      { serverId: remote, directory: "/one" },
    );
    expect(JSON.stringify(h.status())).toContain("Remote event");
    h.route(first);
    expect(h.calls[2]).toMatchObject({
      method: "snapshot",
      options: { server: "local", directory: "/one", timeout: 60 },
    });
    h.calls[2].finish(answer("Local two", 2));
    await settle();
    expect(JSON.stringify(h.strip(props))).toContain("Local two");
    h.emit(
      changed,
      {
        snapshot: { ...answer("Late remote", 3), sessionID: "a" },
        eventLocation: { directory: "/one" },
      },
      { serverId: remote, directory: "/one" },
    );
    expect(JSON.stringify(h.status())).toContain("Local two");
    expect(JSON.stringify(h.status())).not.toContain("Late remote");
    h.dispose();
  });

  it("shows a brief unavailable state when the remote server lacks a compatible plugin", async () => {
    const remote = "ssh:remote";
    const session = { ...first, serverId: remote, directory: "/private" };
    const remoteProps = { sessionId: "a", directory: "/private", server: remote };
    const h = host(session, remote);
    expect(h.strip(remoteProps)).toBeNull();
    h.calls[0].fail({ type: "rpc.unavailable" });
    await settle();
    await vi.advanceTimersByTimeAsync(300);
    expect(h.calls).toHaveLength(2);
    h.calls[1].fail({ type: "rpc.unavailable" });
    await settle();
    await vi.advanceTimersByTimeAsync(700);
    expect(h.calls).toHaveLength(3);
    h.calls[2].fail({ type: "rpc.unavailable" });
    await settle();
    await vi.advanceTimersByTimeAsync(1500);
    expect(h.calls).toHaveLength(4);
    h.calls[3].fail({ type: "rpc.unavailable" });
    await settle();
    expect(h.title.show()).toBeNull();
    expect(h.composer.show(remoteProps)).toBeNull();
    for (const surface of [h.render(remoteProps), h.status(), h.strip(remoteProps)]) {
      expect(JSON.stringify(surface)).toContain("not loaded on this server");
    }
    for (const call of h.calls) {
      expect(call.options).toMatchObject({ server: remote, directory: "/private", timeout: 60 });
    }
    h.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(["/one", "/two"])(
    "drops out-of-order session replies after a switch to %s",
    async (directory) => {
      const h = host();
      const old = h.status();
      h.route({ ...first, id: "b", directory });
      named(old, "Refresh").onPress!();
      expect(h.calls).toHaveLength(2);
      const next = { sessionId: "b", directory };
      h.calls[1].finish({ ...answer("Second"), sessionID: "b" });
      await settle();
      h.calls[0].finish({ ...answer("Stale", 999), sessionID: "a" });
      await settle();
      expect(h.render()).toBeNull();
      expect(h.composer.show(props)).toBeNull();
      expect(h.strip()).toBeNull();
      expect(h.render({ ...next, directory: "/other" })).toBeNull();
      for (const surface of [
        h.render(next),
        h.status(),
        h.strip(next),
        h.composer.show(next),
        h.title.show(),
      ]) {
        expect(JSON.stringify(surface)).toContain("Second");
        expect(JSON.stringify(surface)).not.toContain("Stale");
      }
      h.dispose();
    },
  );

  it("reserves indicator space without showing another chat's quota in the same folder", async () => {
    const h = host();
    const settings = { "sidebar.sessionTokens": true };
    const tokenTotal = "1.20K in · 3.10K out";
    h.calls[0].finish({ ...answer("Shared", 1, settings), sessionID: "a" });
    await settle();
    const height = h.strip(props)?.h;
    expect(height).toBeGreaterThan(0);
    expect(JSON.stringify(h.render(props))).toContain(tokenTotal);

    const next = { ...props, sessionId: "b" };
    const expectLoading = (slot: typeof props, previous: string) => {
      const strip = h.strip(slot);
      expect(strip?.h).toBe(height);
      expect(JSON.stringify(strip)).toContain("Asking the server");
      expect(JSON.stringify(strip)).not.toContain(previous);
      expect(h.composer.show(slot)?.label).toBe("Quota…");
    };
    h.route({ ...first, id: "b" }, () => {
      // Desktop can render the new route before polling the RoutedChanged signal.
      expect(h.calls).toHaveLength(1);
      expect(h.strip(props)).toBeNull();
      expect(h.composer.show(props)).toBeNull();
      expectLoading(next, "Shared");
    });
    expect(h.calls[1]).toMatchObject({
      method: "snapshot",
      input: { sessionID: "b" },
      options: { server: "local", directory: "/one" },
    });
    expect(h.strip(props)).toBeNull();
    expectLoading(next, "Shared");
    expect(JSON.stringify(h.render(next))).not.toContain(tokenTotal);

    h.emit(changed, {
      snapshot: answer("Folder event", 2, settings),
      eventLocation: { directory: "/one" },
    });
    await vi.advanceTimersByTimeAsync(650);
    expectLoading(next, "Folder event");
    expect(JSON.stringify(h.render(next))).not.toContain("Folder event");

    h.calls[1].finish({ ...answer("Updated", 3, settings), sessionID: "b" });
    await settle();
    expect(JSON.stringify(h.strip(next))).toContain("Updated");
    expect(h.composer.show(next)?.label).toContain("Updated");

    h.route(first, () => expectLoading(props, "Updated"));
    expectLoading(props, "Updated");
    expect(h.calls[2].input).toEqual({ sessionID: "a" });
    h.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps saved same-folder visibility settings only until the new snapshot arrives", async () => {
    const h = host();
    h.calls[0].finish(
      answer("First", 1, { "sidebar.show": false, "statusLine.composerPill": false }),
    );
    await settle();

    const next = { ...props, sessionId: "b" };
    h.route({ ...first, id: "b" });
    expect(h.panel.enabled("b")).toBe(false);
    expect(h.composer.show(next)).toBeNull();
    expect(JSON.stringify(h.strip(next))).toContain("Asking the server");
    const snapshot = answer("Second", 2);
    delete snapshot.settings;
    h.calls[1].finish(snapshot);
    await settle();
    expect(h.panel.enabled("b")).toBe(true);
    expect(h.composer.show(next)?.title).toContain("Second");
    h.dispose();
  });

  it("removes the composer loading pill when the new chat has no quota for its model", async () => {
    const h = host();
    h.calls[0].finish(answer("Shared"));
    await settle();
    h.route({ ...first, id: "b" });
    const next = { ...props, sessionId: "b" };
    expect(h.composer.show(next)?.label).toBe("Quota…");

    h.calls[1].finish({ ...answer("Shared", 2), currentModelProviderIds: undefined });
    await settle();
    expect(h.composer.show(next)).toBeNull();
    expect(JSON.stringify(h.strip(next))).toContain("Shared");
    h.dispose();
  });

  it("keeps the strip height and composer pill while a chat in another folder loads", async () => {
    const h = host();
    h.calls[0].finish({ ...answer("First folder"), sessionID: "a" });
    await settle();
    const height = h.strip(props)?.h;
    expect(height).toBeGreaterThan(0);
    const session = { ...first, id: "b", directory: "/two" };
    const slot = { sessionId: session.id, directory: session.directory };
    const checkLoading = () => {
      const strip = h.strip(slot);
      expect(strip?.h).toBe(height);
      expect(JSON.stringify(strip)).toContain("Asking the server");
      expect(JSON.stringify(strip)).not.toContain("First folder");
      expect(h.composer.show(slot)?.label).toBe("Quota…");
    };
    h.route(session, checkLoading);
    await vi.advanceTimersByTimeAsync(500);
    checkLoading();
    expect(h.calls[1]).toMatchObject({
      method: "snapshot",
      input: { sessionID: "b" },
      options: { server: "local", directory: "/two" },
    });

    h.calls[1].finish({ ...answer("Second folder"), sessionID: "b" });
    await settle();
    expect(h.strip(slot)?.h).toBe(height);
    expect(JSON.stringify(h.strip(slot))).toContain("Second folder");
    expect(h.composer.show(slot)?.title).toContain("Second folder");
    h.dispose();
  });

  it("resets the revision on reconnect and ignores the old connection's failure", async () => {
    const h = host();
    h.calls[0].finish(answer("Before", 93));
    await settle();
    h.commands.refresh.run();
    h.connected.emit(false);
    expect(h.title.show()).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
    h.connected.emit(true);
    h.calls[2].finish({ ...answer("After"), serverId: "restart" });
    await settle();
    h.calls[1].fail("expired transport");
    await settle();
    expect(JSON.stringify(h.status())).not.toContain("expired transport");
    expect(h.title.show()?.label).toContain("After");
    h.dispose();
  });

  it("drops an old request failure when a new server announces itself before Connected", async () => {
    const h = host();
    h.calls[0].finish(answer("Before", 85));
    await settle();
    h.commands.refresh.run();
    h.emit(changed, {
      snapshot: { ...answer("After"), serverId: "replacement" },
      eventLocation: { directory: "/one" },
    });
    h.calls[1].fail("stale error");
    await settle();
    expect(JSON.stringify(h.status())).toContain("After");
    expect(JSON.stringify(h.status())).not.toContain("stale error");
    h.dispose();
  });

  it("filters exact event names, session, server and both directory fields before invalidating memoized views", async () => {
    const h = host();
    const loading = h.render();
    h.calls[0].finish(answer("Before"));
    await settle();
    const panel = h.render();
    expect(panel).not.toBe(loading);
    expect(h.render()).toBe(panel);
    const data = { snapshot: answer("Wrong", 99), eventLocation: { directory: "/one" } };
    h.emit(changed + ".other", data);
    h.emit(changed, data, { serverId: "remote" });
    h.emit(changed, data, { directory: "/two" });
    h.emit(changed, { ...data, eventLocation: { directory: "/two" } }, { directory: "/one" });
    h.emit(changed, { snapshot: data.snapshot });
    h.emit(changed, { ...data, snapshot: { ...data.snapshot, sessionID: "b" } });
    expect(h.render()).toBe(panel);
    h.emit(changed, { ...data, snapshot: answer("New", 2) });
    expect(JSON.stringify(h.render())).toContain("New");
    h.emit(changed, { snapshot: answer("Outer", 3) }, { directory: "/one" });
    expect(JSON.stringify(h.render())).toContain("Outer");
    h.emit(changed, { ...data, snapshot: { ...answer("Restart"), serverId: "next" } });
    h.emit(changed, data);
    expect(JSON.stringify(h.render())).toContain("Restart");
    h.dispose();
  });

  it("collapses locally when Rune refuses to shrink a shared pane and expands on a rail press", async () => {
    const app = await loaded(answer("Orchid"));
    const full = app.render()!;
    const collapse = keyed(full, "collapse");
    expect(collapse).toMatchObject({
      role: "button",
      focusable: true,
      hover: "surface-hover",
      label: "Collapse quota",
    });
    collapse.onPress!();
    expect(app.compact).toHaveBeenCalledWith("quota", true);
    const rail = app.render()!;
    expect(rail.maxW).toBe(52);
    expect(named(rail, "›")).toBeDefined();
    rail.children![1].onPress!();
    expect(app.compact).toHaveBeenLastCalledWith("quota", false);
    expect(named(app.render()!, "▾ Quota left")).toBeDefined();
    collapse.onPress!();
    expect(named(app.render({ ...props, compact: true })!, "›")).toBeDefined();
    // Native divider drag exits compact mode without a button press.
    expect(named(app.render()!, "▾ Quota left")).toBeDefined();
    app.route({ ...first, id: "next" });
    collapse.onPress!();
    expect(app.compact).toHaveBeenCalledTimes(3);
    app.dispose();
  });

  it("wakes Rune after render, coalesces quick tab switches and settles a no-op resize", async () => {
    const app = await loaded(comparison());
    const { side } = app;
    const render = () => app.render({ ...props, pane: "side", active: true, width: side.width });
    side.width = 946;
    render();
    side.tabs.set("opencode-quota:quota", "listed");
    side.tabs.set("file:open", "visible");
    app.strip();
    side.tabs.set("opencode-quota:quota", "visible");
    side.tabs.delete("file:open");
    render();
    expect(side.resize).not.toHaveBeenCalled();
    await settle();
    expect(side.resize.mock.calls).toEqual([[0]]);
    // The host kept 946. The next change is the user's first divider drag.
    await vi.advanceTimersByTimeAsync(20);
    side.width = 915;
    app.strip();
    side.tabs.set("file:open", "visible");
    app.strip();
    await settle();
    expect(side.resize).toHaveBeenLastCalledWith(946);
    side.width = 946;
    app.strip();
    side.tabs.delete("file:open");
    app.strip();
    await settle();
    expect(side.resize.mock.calls).toEqual([[0], [946], [915]]);
    app.dispose();
  });

  it.each(["dispose", "route"] as const)("cancels a queued resize on %s", async (action) => {
    const app = await loaded(comparison());
    app.side.width = 946;
    app.render({ ...props, pane: "side", active: true });
    if (action === "dispose") app.dispose();
    else app.route({ ...first, id: "next" });
    await settle();
    expect(app.side.resize).not.toHaveBeenCalled();
    if (action === "route") app.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps a compact panel compact even with a visible bottom terminal", async () => {
    const app = await loaded(comparison());
    const { side } = app;
    const render = (compact = false) =>
      app.render({ ...props, pane: "side", active: true, compact })!;
    side.width = 946;
    render();
    await settle();
    side.width = 320;
    keyed(render(), "collapse").onPress!();
    side.tabs.set("terminal:bottom", "visible");
    // The compact prop can arrive before the 52pt width.
    render(true);
    app.strip();
    await settle();
    expect(side.resize.mock.calls).toEqual([[0]]);
    app.dispose();
  });

  it("lets the native compact divider promote and drag without restoring the old width", async () => {
    const app = await loaded(comparison());
    const { side } = app;
    const render = (compact = false) =>
      app.render({ ...props, pane: "side", active: true, compact })!;
    side.width = 946;
    render();
    await settle();
    side.width = 320;
    render();
    side.width = 405;
    keyed(render(), "collapse").onPress!();
    side.width = 52;
    render(true);
    side.width = 320;
    app.strip();
    render();
    await settle();
    expect(side.resize.mock.calls).toEqual([[0]]);
    side.width = 439;
    app.strip();
    keyed(render(), "collapse").onPress!();
    side.width = 52;
    named(render(true), "›").onPress!();
    app.strip();
    side.width = 946;
    render();
    await settle();
    expect(side.resize.mock.calls).toEqual([[0], [439]]);
    app.dispose();
  });

  it("ignores navigation toggles and hidden pane widths even with a bottom tab", async () => {
    const app = await loaded(comparison());
    const { side } = app;
    const slot = () => app.strip({ ...props, width: 1600 });
    side.width = 946;
    app.render({ ...props, active: true, pane: "side" });
    await settle();
    side.width = 320;
    slot();
    side.width = 405;
    slot();
    side.width = 645;
    slot();
    side.tabs.set("opencode-quota:quota", "listed");
    side.tabs.set("file:open", "visible");
    slot();
    await settle();
    side.width = 946;
    slot();
    side.width = 706;
    slot();
    side.tabs.delete("file:open");
    side.width = 821;
    slot();
    side.open = false;
    side.tabs.set("terminal:bottom", "visible");
    side.width = 581;
    slot();
    side.open = true;
    side.tabs.delete("terminal:bottom");
    side.tabs.set("opencode-quota:quota", "visible");
    app.render({ ...props, active: true, pane: "side" });
    await settle();
    expect(side.resize.mock.calls).toEqual([[0], [946], [405]]);
    side.width = 405;
    slot();
    side.tabs.set("file:open", "visible");
    slot();
    await settle();
    expect(side.resize).toHaveBeenLastCalledWith(946);
    app.dispose();
  });

  it("keeps the first viewport measurement when the window slot runs before the panel", async () => {
    const app = await loaded(comparison());
    const { side } = app;
    side.width = 946;
    app.strip({ ...props, width: 1546 });
    const render = () => app.render({ ...props, active: true, pane: "side", width: side.width });
    render();
    await settle();
    side.width = 320;
    render();
    side.width = 420;
    render();
    app.strip({ ...props, width: 1646 });
    side.tabs.set("file:open", "visible");
    app.strip({ ...props, width: 1646 });
    await settle();
    side.width = 946;
    app.strip({ ...props, width: 1646 });
    side.tabs.delete("file:open");
    app.strip({ ...props, width: 1646 });
    await settle();
    expect(side.resize.mock.calls).toEqual([[0], [946], [0]]);
    app.dispose();
  });

  it("captures a same-bucket drag on a cached session without panel render or focus", async () => {
    const app = await loaded(comparison());
    const { side } = app;
    const slot = (sessionId = first.id) => app.strip({ ...props, sessionId, width: 1546 });
    side.width = 946;
    app.render({ ...props, active: true, pane: "side" });
    await settle();
    side.width = 320;
    slot();
    side.width = 416;
    slot();
    app.route({ ...first, id: "next" });
    side.tabs.set("opencode-quota:quota", "closed");
    slot("next");
    app.route(first);
    side.tabs.set("opencode-quota:quota", "visible");
    slot();
    side.width = 431;
    slot();
    side.tabs.set("file:open", "visible");
    slot();
    await settle();
    side.width = 946;
    slot();
    side.tabs.delete("file:open");
    slot();
    await settle();
    expect(side.resize.mock.calls).toEqual([[0], [946], [431]]);
    app.dispose();
  });

  it("returns space to chat and restores the other tab from the hidden bottom slot without a Quota render", async () => {
    const app = await loaded(comparison({ "statusLine.show": false }));
    const { side } = app;
    side.tabs.set("file:open", "listed");
    const render = () => app.render({ ...props, pane: "side", active: true, width: side.width });
    render();
    await settle();
    expect(side.resize).not.toHaveBeenCalled();
    side.width = 946;
    render();
    render();
    await settle();
    expect(side.resize.mock.calls).toEqual([[0]]);
    side.width = 320;
    render();
    side.width = 568;
    render();
    expect(app.strip()).toBeNull();
    side.tabs.set("opencode-quota:quota", "listed");
    side.tabs.set("file:open", "visible");
    expect(app.strip()).toBeNull();
    app.strip();
    await settle();
    expect(side.resize.mock.calls).toEqual([[0], [946]]);
    side.width = 946;
    app.strip();
    side.width = 820;
    app.strip();
    side.tabs.set("opencode-quota:quota", "visible");
    side.tabs.set("file:open", "listed");
    render();
    await settle();
    expect(side.resize.mock.calls).toEqual([[0], [946], [568]]);
    side.width = 568;
    render();
    side.tabs.set("file:open", "visible");
    app.strip();
    await settle();
    expect(side.resize).toHaveBeenLastCalledWith(820);
    side.width = 820;
    app.strip();
    side.tabs.delete("file:open");
    app.strip();
    await settle();
    expect(side.resize).toHaveBeenLastCalledWith(568);
    side.width = 568;
    side.tabs.set("file:open", "visible");
    app.render({ ...props, pane: "bottom", active: true });
    await settle();
    expect(side.resize).toHaveBeenLastCalledWith(820);
    app.dispose();
  });

  it.each([true, false])(
    "preserves an expanded width through compact mode (native %s)",
    async (native) => {
      const app = await loaded(comparison());
      const { side } = app;
      const render = (compact = false) =>
        app.render({ ...props, pane: "side", active: true, width: side.width, compact })!;
      side.width = 946;
      render();
      await settle();
      side.width = 320;
      render();
      side.width = 405;
      keyed(render(), "collapse").onPress!();
      side.width = native ? 52 : 405;
      app.strip();
      const rail = render(native);
      await settle();
      expect(side.resize.mock.calls).toEqual([[0]]);
      named(rail, "›").onPress!();
      side.width = 946;
      render();
      await settle();
      expect(side.resize.mock.calls).toEqual([[0], [405]]);
      side.width = 405;
      render();
      side.tabs.set("opencode-quota:quota", "listed");
      side.tabs.set("file:open", "visible");
      app.strip();
      await settle();
      expect(side.resize).toHaveBeenLastCalledWith(946);
      app.dispose();
    },
  );

  it("keeps the exact drag width across a window resize and a session switch", async () => {
    const app = await loaded(comparison());
    const { side } = app;
    const render = () => app.render({ ...props, active: true, pane: "side", width: side.width });
    side.width = 946;
    render();
    await settle();
    side.width = 320;
    app.strip({ ...props, width: 1546 });
    side.width = 416;
    render();
    app.strip({ ...props, width: 1546 });
    side.width = 431;
    app.strip({ ...props, width: 1546 });
    side.width = 531;
    render();
    app.strip({ ...props, width: 1646 });
    app.route({ ...first, id: "next" });
    side.width = 810;
    side.tabs.set("opencode-quota:quota", "listed");
    app.strip({ ...props, sessionId: "next", width: 1646 });
    await settle();
    expect(side.resize.mock.calls).toEqual([[0]]);
    side.tabs.set("opencode-quota:quota", "visible");
    app.render({ ...props, sessionId: "next", active: true, pane: "side", width: side.width });
    await settle();
    expect(side.resize.mock.calls).toEqual([[0], [431]]);
    app.dispose();
  });

  it("leaves bottom, split, narrow, shared and inactive panels alone on first render", async () => {
    const app = await loaded(comparison());
    const { side } = app;
    side.width = 946;
    for (const pane of ["bottom", "split"] as const) {
      app.render({ ...props, active: true, pane });
      await settle();
      expect(side.resize).not.toHaveBeenCalled();
    }
    app.render({ ...props, active: false, pane: "side" });
    side.narrow = true;
    app.render({ ...props, active: true, pane: "side" });
    side.narrow = false;
    side.tabs.set("review:review", "visible");
    app.render({ ...props, active: true, pane: "side" });
    await settle();
    expect(side.resize).not.toHaveBeenCalled();
    side.tabs.set("review:review", "listed");
    app.render({ ...props, active: true, pane: "side" });
    await settle();
    expect(side.resize.mock.calls).toEqual([[0]]);
    app.dispose();
  });

  it("fills the measured side pane across narrow and manually enlarged widths", async () => {
    const app = await loaded(comparison({ "layout.barWidth": "fill" }));
    const widths = [260, 340, 500, 900].map((width) => {
      const panel = app.render({ ...props, width })!;
      expect(panel).toMatchObject({ w: "full", h: "full", scrollY: true });
      expect(panel.maxW).toBeUndefined();
      expect(panel.children).toHaveLength(1);
      const content = panel.children![0];
      expect(content).toMatchObject({ w: "full" });
      expect(content.maxW).toBeUndefined();
      expect(content.scrollY).toBeFalsy();
      const bars = tracks(panel);
      const size = Number(bars[0].w);
      expect(bars.every((bar) => bar.w === size)).toBe(true);
      expect(
        size +
          Number(named(panel, "5h").w) +
          Number(named(panel, "38%").w) +
          Number(named(panel, "3h").w) +
          42,
      ).toBe(width);
      return size;
    });
    expect(widths[0]).toBeGreaterThan(0);
    expect(widths[1] - widths[0]).toBe(80);
    expect(widths[3] - widths[2]).toBe(400);
    app.dispose();
  });

  it("retains local providers on the way to Settings while refreshing the folder without session events", async () => {
    const app = host(first, "local", "/unrelated-draft");
    const snapshot = { ...answer("Live local"), sessionID: first.id };
    app.calls[0].finish(snapshot);
    await settle();
    app.route(null);
    expect(app.call("snapshot")).toMatchObject({
      input: {},
      options: { directory: first.directory },
    });
    expect(app.title.show()?.label).toContain("Live local");
    expect(app.render()).toBeNull();
    app.page();
    await settle();
    app.call("settingsSchema").reply({ rules: SETTINGS_SCHEMA, path: "/tmp/settings.jsonc" });
    await settle();
    app.call("settings").reply(snapshot.settings);
    await settle();
    expect(named(app.page(), "Live local")).toBeDefined();
    for (const call of app.calls.slice(1)) {
      expect(call.options).toMatchObject({ server: "local", directory: first.directory });
      expect(call.input).not.toHaveProperty("sessionID");
    }
    app.emit(
      changed,
      { snapshot: { ...answer("Old session", 2), sessionID: first.id } },
      { directory: first.directory },
    );
    expect(named(app.page(), "Live local")).toBeDefined();
    app.call("snapshot").finish(answer("Updated local", 3));
    await settle();
    expect(named(app.page(), "Updated local")).toBeDefined();
    const beforeTitlePill = app.title.show();
    app.route({ ...first, id: "next", directory: "/two" });
    expect(app.title.show()).toEqual(beforeTitlePill);
    expect(app.call("snapshot").options).toMatchObject({ directory: "/two" });
    app.dispose();
  });

  it("uses each server's own composer folder on initial Home", () => {
    const local = host(null, "local", "/draft");
    expect(local.call("snapshot").options).toMatchObject({
      server: "local",
      directory: "/draft",
    });
    local.dispose();
    const remote = host(null, "ssh:remote", "/private");
    expect(remote.call("snapshot").options).toMatchObject({
      server: "ssh:remote",
      directory: "/private",
    });
    remote.dispose();
  });

  it("follows a changed local Home folder after moving from a local session through remote", async () => {
    const remote = "ssh:remote";
    const h = host();
    h.calls[0].finish(answer("Local session"));
    await settle();
    h.route({ ...first, serverId: remote, directory: "/private" });
    expect(h.calls[1]).toMatchObject({
      method: "snapshot",
      options: { server: remote, directory: "/private", timeout: 60 },
    });
    h.calls[1].finish({ ...answer("Remote session"), sessionID: first.id });
    await settle();
    h.select("local", "/two");
    h.route(null);
    expect(h.calls[2]).toMatchObject({
      method: "snapshot",
      input: {},
      options: { server: "local", directory: "/two", timeout: 60 },
    });
    h.dispose();
  });

  it("reconnects when the local Home folder changes on the same server", async () => {
    const h = host(null, "local", "/one");
    expect(h.calls[0]).toMatchObject({
      method: "snapshot",
      options: { server: "local", directory: "/one", timeout: 60 },
    });
    h.select("local", "/two");
    expect(h.calls[1]).toMatchObject({
      method: "snapshot",
      options: { server: "local", directory: "/two", timeout: 60 },
    });
    h.dispose();
  });

  it("tracks a new Home draft after retaining the local session folder for Settings", () => {
    const h = host(first, "local", "/unrelated-draft");
    h.route(null);
    expect(h.call("snapshot").options).toMatchObject({ directory: "/one" });
    h.select("local", "/two");
    expect(h.call("snapshot").options).toMatchObject({ directory: "/two" });
    h.dispose();
  });

  it("uses native compact mode and invalidates the panel memo on each toggle", async () => {
    const h = host();
    h.calls[0].finish(answer("Active"));
    await settle();
    const full = h.render()!;
    expect(JSON.stringify(full)).toContain("1.20K");
    keyed(full, "collapse").onPress!();
    expect(h.compact).toHaveBeenCalledWith("quota", true);
    const folded = h.render({ ...props, compact: true })!;
    expect(JSON.stringify(folded)).toContain("Active");
    expect(JSON.stringify(folded)).not.toContain("1.20K");
    folded.children![0].onPress!();
    expect(h.compact).toHaveBeenLastCalledWith("quota", false);
    h.dispose();
  });

  it("withdraws contributions, cancels timers and subscriptions, and ignores late results", async () => {
    const h = host();
    h.commands.quota.run();
    h.calls[0].finish(answer("Ready", 1, { "statusLine.autoScrollSeconds": 2 }));
    await settle();
    expect(h.listeners()).toBe(16);
    h.commands.refresh.run();
    h.dispose();
    expect(h.listeners()).toBe(0);
    expect(h.withdrawn).toHaveBeenCalledTimes(10);
    expect(h.close).toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    const redraws = h.redraw.mock.calls.length;
    h.calls[1].finish(answer("Late", 2));
    await vi.advanceTimersByTimeAsync(120000);
    expect(h.redraw).toHaveBeenCalledTimes(redraws);
    expect(h.calls).toHaveLength(2);
    expect(h.show).not.toHaveBeenCalled();
  });

  it.each(["flat", "nested"])(
    "shows an actionable reply toast for %s folderless local turns",
    async (kind) => {
      const h = host();
      const options = { "toast.afterReply": "always", "toast.seconds": 3 };
      h.calls[0].finish(answer("Before", 1, options));
      await settle();
      const type = "session.execution.succeeded";
      const wrong = { directory: "/other" };
      const turn = { sessionID: "a" };
      h.emit(type, { sessionID: "b" });
      h.emit(type, { data: { sessionID: "b" } });
      h.emit(type, { sessionID: "b", data: turn });
      h.emit(type, turn, { serverId: "remote" });
      h.emit(type, { data: turn }, wrong);
      h.emit(type, { data: turn, eventLocation: wrong });
      h.emit(type, { data: { ...turn, eventLocation: wrong } }, { directory: "/one" });
      expect(h.calls).toHaveLength(1);
      h.emit(type, kind === "flat" ? turn : { data: turn });
      expect(h.calls).toHaveLength(2);
      expect(h.calls[1].input).toEqual({ reason: "turn", sessionID: "a" });
      const reply = answer("Orchid", 2, options);
      reply.providers[0].rows[0].resetsAt = new Date(Date.now() + 3600000).toISOString();
      h.calls[1].finish(reply);
      await settle();
      expect(h.show).toHaveBeenCalledTimes(1);
      expect(h.show).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "Quota",
          description: expect.stringMatching(/Orchid: .*74% left.*1h/),
          actions: [expect.objectContaining({ label: "Open quota", run: expect.any(Function) })],
        }),
      );
      const [toast] = h.show.mock.calls[0];
      toast.actions![0].run();
      expect(h.open).toHaveBeenCalledWith("quota");
      await vi.advanceTimersByTimeAsync(3000);
      expect(h.show.mock.results[0].value.Dismiss).toHaveBeenCalledTimes(1);
      h.dispose();
      toast.actions![0].run();
      expect(h.open).toHaveBeenCalledTimes(1);
    },
  );

  it("dismisses an all-provider error after the configured seconds and remembers it across routes", async () => {
    const h = host();
    const snapshot = answer("Offline", 1, { "toast.seconds": 2, "toast.afterReply": "off" });
    snapshot.providers[0].error = { code: "network" };
    h.calls[0].finish(snapshot);
    await settle();
    h.emit("session.execution.succeeded", { sessionID: "a", eventLocation: { directory: "/one" } });
    h.calls[1].finish(snapshot);
    await settle();
    expect(h.show).toHaveBeenCalledWith(expect.objectContaining({ variant: "error", duration: 2 }));
    const dismiss = h.show.mock.results[0].value.Dismiss;
    await vi.advanceTimersByTimeAsync(1999);
    expect(dismiss).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(dismiss).toHaveBeenCalledTimes(1);
    h.route({ ...first, id: "b", directory: "/two" });
    h.call("snapshot").finish(answer("Second"));
    await settle();
    h.route(first);
    h.call("snapshot").finish(snapshot);
    await settle();
    h.emit("session.execution.succeeded", { sessionID: "a", eventLocation: { directory: "/one" } });
    h.call("refresh").finish(snapshot);
    await settle();
    expect(h.show).toHaveBeenCalledTimes(1);
    h.dispose();
    expect(dismiss).toHaveBeenCalledTimes(1);
  });

  it("honors reset notices being turned off in the same folder while a turn is pending", async () => {
    const values = { "toast.resetNotice": "all", "toast.afterReply": "off" };
    const h = await loaded(answer("First", 1, values));
    const eventLocation = { directory: "/one" };
    h.emit("session.execution.succeeded", { sessionID: "a", eventLocation });
    const snapshot = answer("First", 2, values);
    snapshot.resetNotices.push({
      id: "waiting",
      atMs: Date.now(),
      rowId: "openai.week",
      providerId: "openai",
      label: "Weekly",
      window: "week",
      percentRemaining: 100,
    });
    h.emit(changed, { snapshot, eventLocation });
    expect(h.show).not.toHaveBeenCalled();
    const latest = answer("First", 3, { ...values, "toast.resetNotice": "off" });
    h.emit(changed, { snapshot: latest, eventLocation });
    h.call("refresh").finish(latest);
    await settle();
    expect(h.show).not.toHaveBeenCalled();
    h.dispose();
  });

  it("disposes queued and visible toasts when the route changes", async () => {
    const h = host();
    const values = { "toast.resetNotice": "all", "toast.afterReply": "always" };
    h.calls[0].finish(answer("First", 1, values));
    await settle();
    const eventLocation = { directory: "/one" };
    h.emit("session.execution.succeeded", { sessionID: "a", eventLocation });
    h.calls[1].finish(answer("Visible first", 2, values));
    await settle();
    expect(h.show).toHaveBeenCalledTimes(1);
    const oldToast = h.show.mock.results[0].value;
    h.emit("session.execution.succeeded", { sessionID: "a", eventLocation });
    const snapshot = answer("Queued reset", 3, values);
    snapshot.resetNotices.push({
      id: "waiting",
      atMs: Date.now(),
      rowId: "openai.week",
      providerId: "openai",
      label: "Weekly",
      window: "week",
      percentRemaining: 100,
    });
    h.emit(changed, { snapshot, eventLocation });
    expect(h.title.show()?.label).toContain("Queued reset");
    expect(h.show).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(100);
    h.route({ ...first, id: "b", directory: "/two" });
    expect(oldToast.Dismiss).toHaveBeenCalledTimes(1);
    h.calls[3].finish(answer("Second", 1, values));
    await settle();
    expect(h.show).toHaveBeenCalledTimes(1);
    h.calls[2].finish(snapshot);
    await settle();
    expect(h.show).toHaveBeenCalledTimes(1);
    expect(h.listeners()).toBe(16);
    h.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("uses shared turn triggers and announces a reset once, even after returning to the route", async () => {
    const h = host();
    const options = {
      "toast.afterQuestion": true,
      "toast.afterReply": "always",
      "toast.resetNotice": "all",
    };
    h.calls[0].finish(answer("QuotaTest", 1, options));
    await settle();
    const turn = {
      sessionID: "a",
      eventLocation: { directory: "/one" },
      id: "question",
      name: "question",
    };
    h.emit("session.execution.succeeded", { ...turn, sessionID: "b" });
    h.emit("session.compaction.ended", { ...turn, eventLocation: { directory: "/two" } });
    h.emit("session.tool.input.started", turn);
    h.emit("session.tool.failed", turn);
    h.emit("session.tool.success", turn);
    expect(h.calls).toHaveLength(1);
    h.emit("session.step.ended", turn);
    h.calls[1].finish(answer("QuotaTest", 2, options));
    await settle();
    expect(h.show).not.toHaveBeenCalled();
    h.emit("session.tool.input.started", turn);
    h.emit("session.tool.success", turn);
    const snapshot = answer("QuotaTest", 3, options);
    snapshot.resetNotices.push({
      id: "reset",
      atMs: Date.now(),
      rowId: "openai.week",
      providerId: "openai",
      label: "Weekly",
      window: "week",
      percentRemaining: 100,
    });
    h.emit(changed, { snapshot, eventLocation: turn.eventLocation });
    expect(h.show).not.toHaveBeenCalled();
    h.calls[2].finish(snapshot);
    await settle();
    expect(h.show).toHaveBeenCalledTimes(2);
    expect(h.show).toHaveBeenLastCalledWith(
      expect.objectContaining({
        title: "Quota available",
        description: expect.stringContaining("100%"),
      }),
    );
    h.emit(changed, { snapshot, eventLocation: turn.eventLocation });
    expect(h.show).toHaveBeenCalledTimes(2);
    for (const type of ["session.execution.succeeded", "session.compaction.ended"]) {
      h.emit(type, turn);
      expect(h.calls.at(-1)?.input).toEqual({ reason: "turn", sessionID: "a" });
      h.calls.at(-1)!.finish(snapshot);
      await settle();
    }
    expect(h.show).toHaveBeenCalledTimes(4);
    h.route({ ...first, id: "b", directory: "/two" });
    h.call("snapshot").finish(answer("Second", 1, options));
    await settle();
    h.route(first);
    h.call("snapshot").finish(snapshot);
    await settle();
    expect(h.show).toHaveBeenCalledTimes(4);
    h.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });
});

function comparison(values: Record<string, unknown> = {}) {
  const snapshot = answer("OpenAI/Codex", 1, values);
  const hour = 3600000;
  const at = (hours: number) => new Date(Date.now() + hours * hour).toISOString();
  snapshot.providers[0].okAtMs = Date.now() - 120000;
  snapshot.providers[0].rows = [
    quotaRow("openai.short", {
      label: "Five hours",
      account: "work",
      window: "five_hour",
      percentRemaining: 38,
      windowStartedAt: at(-2),
      resetsAt: at(3),
    }),
    quotaRow("openai.week", {
      label: "Weekly",
      account: "work",
      window: "week",
      percentRemaining: 82,
      windowStartedAt: at(-126),
      resetsAt: at(42),
    }),
  ];
  snapshot.providers.push(
    providerSnapshot("other", "Orchid", [
      quotaRow("other.week", {
        label: "Weekly",
        window: "week",
        percentRemaining: 12,
      }),
    ]),
  );
  return snapshot;
}

async function loaded(snapshot: QuotaSnapshot) {
  const h = host();
  h.calls[0].finish(snapshot);
  await settle();
  return h;
}

function cardRows(tree: Tree) {
  return tree.children![1].children!.filter(
    (node) => node.kind === "row" && node.align === "start",
  );
}

describe("native Rune quota layouts", () => {
  it.each([
    ["blocks", 6, 1, 1],
    ["rounded-blocks", 6, 3, 1],
    ["shades", 6, 1, 0.65],
    ["rounded-shades", 6, 3, 0.65],
    ["line", 2, 1, 1],
  ] as const)(
    "draws the native %s track, fill and centered marker",
    async (shape, h, radius, opacity) => {
      const app = await loaded(comparison({ "layout.bar": shape, "layout.barWidth": 10 }));
      const [bar] = tracks(app.render(), h);
      expect(bar).toMatchObject({ w: 80, h, radius, fill: "text-weak" });
      expect(bar.children).toMatchObject([
        { w: 30, h, radius, opacity, fill: "status-warning" },
        { w: 2, h: 10, pin: { top: (h - 10) / 2, left: 47 } },
      ]);
      app.dispose();
    },
  );

  it.each(["squares", "dots"])(
    "draws separate %s with proportional used fill and marker",
    async (shape) => {
      const app = await loaded(
        comparison({ "layout.bar": shape, "layout.barWidth": 10, "words.percent": "used" }),
      );
      const [bar] = tracks(app.render());
      const cells = bar.children!.slice(0, -1);
      expect(cells).toHaveLength(10);
      for (const [index, cell] of cells.entries()) {
        expect(cell).toMatchObject({
          w: 6,
          h: 6,
          radius: shape === "dots" ? 3 : 1,
          fill: index < 6 ? "status-warning" : "text-weak",
        });
        if (index) expect(cell.pin!.left).toBeGreaterThan(cells[index - 1].pin!.left + 6);
      }
      expect(cells.at(-1)!.pin!.left).toBe(74);
      expect(bar.children!.at(-1)).toMatchObject({ w: 2, h: 10, pin: { left: 31, top: -2 } });
      app.dispose();
    },
  );

  it.each([true, false])(
    "uses native sidebar dividers when available (%s) and keeps the compact rail clean",
    async (native) => {
      const app = host();
      if (!native) delete app.ui.divider;
      app.calls[0].finish(
        comparison({
          "sidebar.providerOrder": ["---", "openai", "---", "away", "---", "other", "---"],
          "colors.separator": "#789abc",
        }),
      );
      await settle();
      const [title, leading, first, between, second] = app.render()!.children![0].children!;
      expect(named(title, "▾ Quota left")).toBeDefined();
      const color = { hex: "#789abc" };
      const divider = native ? { kind: "divider", color } : { kind: "box", h: 1, fill: color };
      expect(leading).toMatchObject({ ...divider, w: "full" });
      expect(named(first, "OpenAI/Codex")).toBeDefined();
      expect(between).toMatchObject({ ...divider, w: "full" });
      expect(named(second, "Orchid")).toBeDefined();
      const rules = (tree: Tree | null) =>
        nodes(tree).filter((node) => node.kind === "divider" || node.h === 1);
      expect(rules(app.render())).toHaveLength(2);
      expect(rules(app.render({ ...props, compact: true }))).toEqual([]);
      app.dispose();
    },
  );

  it("resizes the shared inline grid without a refresh and preserves independent fills and ticks", async () => {
    const h = await loaded(
      comparison({
        "layout.bar": "rounded-blocks",
        "colors.empty": "#123456",
        "colors.label": "#abcdef",
      }),
    );
    const widths = [];
    for (const width of [320, 420, 320]) {
      const tree = h.render({ ...props, width })!;
      expect(tree).toMatchObject({ w: "full", h: "full", scrollY: true });
      expect(tree.children![0]).toMatchObject({ px: 12, py: 10, gap: 8, w: "full" });
      expect(tree.children![0].maxW).toBeUndefined();
      expect(named(tree, "▾ Quota left")).toMatchObject({
        weight: "semibold",
        color: "text-strong",
      });
      expect(named(tree, "Limits")).toMatchObject({ variant: "ghost" });
      expect(named(tree, "OpenAI/Codex")).toMatchObject({
        size: 12,
        weight: "semibold",
        color: "text-strong",
      });
      expect(named(tree, "work")).toMatchObject({ color: "text-weak" });
      expect(named(tree, "Session")).toMatchObject({ weight: "semibold" });
      const bars = tracks(tree);
      expect(bars).toHaveLength(3);
      const w = Number(bars[0].w);
      widths.push(w);
      const label = Number(named(tree, "5h").w);
      expect(label).toBeLessThanOrEqual(20);
      expect(named(tree, "7d").w).toBe(label);
      const value = named(tree, "38%");
      const reset = named(tree, "3h");
      expect(reset).toMatchObject({
        tabular: true,
        textAlign: "end",
        noWrap: true,
        color: "text-weak",
      });
      expect(named(tree, "1.8d").w).toBe(reset.w);
      expect(label + w + Number(value.w) + Number(reset.w) + 18 + 24).toBe(width);
      const rows = nodes(tree).filter((node) => node.py === 2 && node.gap === 6);
      expect(rows).toHaveLength(3);
      for (const [index, pct] of [38, 82, 12].entries()) {
        expect(tracks(rows[index])).toEqual([bars[index]]);
        expect(named(rows[index], pct + "%")).toMatchObject({
          w: value.w,
          tabular: true,
          noWrap: true,
          textAlign: "end",
        });
        expect(bars[index]).toMatchObject({ w, fill: { hex: "#123456" } });
        expect(bars[index].clip).toBeFalsy();
        expect(bars[index].children![0]).toMatchObject({
          w: Math.round((w * pct) / 100),
          radius: 3,
        });
        const even = [60, 25][index];
        if (even === undefined) expect(bars[index].children).toHaveLength(1);
        else
          expect(bars[index].children![1]).toMatchObject({
            w: 2,
            h: 10,
            radius: 1,
            pin: { top: -2, left: Math.round((w * even) / 100) - 1 },
            fill: { hex: "#abcdef" },
          });
      }
      expect(nodes(tree).find((node) => node.pl === label + 6)?.children?.[0].text).toContain(
        "runs out",
      );
    }
    expect(widths).toEqual([widths[0], widths[0] + 100, widths[0]]);
    expect(tracks(h.render({ ...props, width: 0 }))[0].w).toBe(widths[0]);
    expect(h.calls).toHaveLength(1);
    h.dispose();
  });

  it.each(["left", "used"])(
    "keeps %s edge ticks visible, skips zero fills and colors by remaining quota",
    async (percent) => {
      const snapshot = comparison({
        "words.percent": percent,
        "colors.low": "#cc1111",
        "colors.good": "#11cc11",
      });
      const [empty, full] = snapshot.providers[0].rows;
      empty.percentRemaining = 0;
      full.percentRemaining = 100;
      empty.windowStartedAt = full.windowStartedAt = new Date(Date.now()).toISOString();
      const h = await loaded(snapshot);
      const [first, second, third] = tracks(h.render());
      const used = percent === "used";
      const w = Number(first.w);
      const tick = { pin: { top: -2, left: used ? 1 : w - 3 }, w: 2 };
      expect((used ? second : first).children).toEqual([expect.objectContaining(tick)]);
      expect((used ? first : second).children).toMatchObject([
        { w, fill: { hex: used ? "#cc1111" : "#11cc11" } },
        tick,
      ]);
      expect(third.children).toMatchObject([
        { w: Math.round(w * (used ? 0.88 : 0.12)), fill: { hex: "#cc1111" } },
      ]);
      expect(named(h.render()!, used ? "88%" : "12%")).toBeDefined();
      h.dispose();
    },
  );

  it("caps labels and fixed columns, joins reset shares and retains plain and stale rows", async () => {
    const label = "Five hour rolling provider allowance with a long custom name";
    const snapshot = comparison({
      "sidebar.names": { "openai.short": label },
      "words.reset": "percent",
      "layout.barWidth": 5,
      "layout.providerGap": 2,
    });
    snapshot.providers[1].error = { code: "network" };
    snapshot.providers[1].rows.push(
      quotaRow("other.balance", { type: "usage", text: "Unlimited" }),
    );
    const h = await loaded(snapshot);
    const tree = h.render({ ...props, width: 420 })!;
    expect(named(tree, label)).toMatchObject({
      w: Math.floor(396 * 0.4),
      truncate: true,
      help: label,
    });
    expect(nodes(tree).some((node) => node.gap === 20)).toBe(true);
    expect(tracks(tree).map((bar) => bar.w)).toEqual([40, 40, 40]);
    expect(
      nodes(tree).some((node) => node.gap === 0 && node.children?.[1].text === "/60% 3h"),
    ).toBe(true);
    expect(named(tree, "Unlimited")).toMatchObject({ grow: 1 });
    expect(named(tree, "Can't reach Orchid")).toMatchObject({ color: "status-danger-strong" });
    expect(named(tree, "12%")).toBeDefined();
    h.dispose();
  });

  it("disables graphical bars on every surface without hiding numbers", async () => {
    const h = await loaded(comparison({ "layout.bar": "none" }));
    for (const tree of [h.render(), h.render({ ...props, compact: true }), h.strip(), h.status()]) {
      expect(tracks(tree)).toHaveLength(0);
      expect(tracks(tree, 8)).toHaveLength(0);
      expect(JSON.stringify(tree)).toContain("12%");
    }
    h.dispose();
  });

  it("distinguishes accounts on a 52pt rail with unsplit percentages, full help and a single expand press", async () => {
    const snapshot = comparison();
    snapshot.providers[0].rows[1].account = "personal";
    snapshot.providers[0].rows[1].percentRemaining = 100;
    snapshot.providers[1].error = { code: "network" };
    const h = await loaded(snapshot);
    const rail = h.render({ ...props, width: 52, compact: true })!;
    expect(rail).toMatchObject({ px: 4, scrollY: true, align: "center" });
    const groups = rail.children!.slice(1);
    expect(groups).toHaveLength(3);
    expect(new Set(groups.map((group) => group.children![0].text)).size).toBe(3);
    for (const group of groups) {
      expect(group.w).toBe(44);
      expect(group.label).toEqual(group.help);
      expect(group.children![0].text!.length).toBeLessThanOrEqual(5);
      expect(group.children![1]).toMatchObject({ size: 11, tabular: true, noWrap: true });
    }
    expect(groups[0].help).toMatch(/OpenAI\/Codex.*work.*5h.*38%.*3h/u);
    expect(groups[1].help).toContain("personal");
    expect(named(rail, "100%")).toMatchObject({ truncate: false });
    expect(named(rail, "⚠")).toBeDefined();
    expect(tracks(rail)[0].w).toBe(40);
    named(rail, "›").onPress!();
    expect(h.compact).toHaveBeenCalledWith("quota", false);
    h.dispose();
  });

  it("right-aligns complete status groups, reduces detail, and reserves both manual and automatic paging controls", async () => {
    const snapshot = comparison({ "layout.separator": " | ", "statusLine.autoScrollSeconds": 2 });
    snapshot.providers.push(
      providerSnapshot("last", "Third", [quotaRow("last.week", { percentRemaining: 92 })]),
    );
    const h = await loaded(snapshot);
    const strip = (width: number) => h.strip({ ...props, width })!;
    const wide = strip(1000);
    expect(wide).toMatchObject({
      w: "full",
      h: 26,
      px: 12,
      gap: 6,
      justify: "end",
      align: "center",
    });
    expect(wide.children!.map((item) => item.text)).toEqual([
      undefined,
      " | ",
      undefined,
      " | ",
      undefined,
    ]);
    expect(named(wide, " | ")).toMatchObject({ color: "text-weak" });
    expect(tracks(wide).map((bar) => bar.w)).toEqual([40, 40, 40]);
    expect(tracks(wide)[0].children).toMatchObject([{ w: 15 }, { pin: { left: 23, top: -2 } }]);
    for (const field of nodes(wide).filter((node) => node.text)) {
      expect(field).toMatchObject({ size: 12, tabular: true, noWrap: true });
      expect(field).not.toHaveProperty("mono");
    }
    wide.children![0].onPress!();
    expect(h.open).toHaveBeenCalledWith("quota");
    expect(tracks(strip(345))).toHaveLength(0);
    const firstPage = strip(210);
    expect(firstPage.children).toHaveLength(2);
    expect(named(firstPage.children![0], "OpenAI/Codex")).toBeDefined();
    expect(named(firstPage.children![0], "38%")).toBeDefined();
    expect(named(firstPage.children![1], "+2 ›")).toBeDefined();
    firstPage.children![1].onPress!();
    const middle = strip(210);
    expect(middle.children!.map((node) => node.label)).toEqual([
      "Previous providers",
      expect.stringContaining("Orchid"),
      "More providers",
    ]);
    expect(named(middle, "12%")).toBeDefined();
    await vi.advanceTimersByTimeAsync(2000);
    const last = strip(210);
    expect(last.children).toHaveLength(2);
    expect(named(last, "Third")).toBeDefined();
    expect(named(last, "92%")).toBeDefined();
    last.children![0].onPress!();
    expect(named(strip(210), "Orchid")).toBeDefined();
    h.dispose();
  });

  it("auto-pages after returning to a previously memoized narrow strip width", async () => {
    const h = await loaded(comparison({ "statusLine.autoScrollSeconds": 2 }));
    const narrow = { ...props, width: 190 };
    expect(named(h.strip(narrow)!, "+1 ›")).toBeDefined();
    expect(named(h.strip({ ...props, width: 900 })!, "Orchid")).toBeDefined();
    expect(named(h.strip(narrow)!, "+1 ›")).toBeDefined();
    await vi.advanceTimersByTimeAsync(2000);
    expect(named(h.strip(narrow)!, "Orchid")).toBeDefined();
    h.dispose();
  });

  it("honors status width in columns, the one-provider bar, and panel visibility", async () => {
    const h = await loaded(comparison({ "statusLine.detail": "one" }));
    const tree = h.strip()!;
    expect(tracks(tree).map((bar) => bar.w)).toEqual([80]);
    expect(named(tree, "38% left")).toBeDefined();
    expect(named(tree, "5h")).toBeDefined();
    expect(named(tree, "3h")).toBeDefined();
    expect(JSON.stringify(tree)).not.toContain("Orchid");
    const update = (values: Record<string, unknown>, revision: number) =>
      h.emit(changed, { snapshot: { ...comparison(values), revision } }, { directory: "/one" });
    update({ "statusLine.width": 24 }, 2);
    expect(named(h.strip({ ...props, width: 1200 })!, "+1 ›")).toBeDefined();
    update({ "statusLine.withSidePanel": false }, 3);
    expect(h.strip()).toBeNull();
    h.dispose();
  });

  it("keeps pill selections and warnings with longer accessible summaries", async () => {
    const snapshot = comparison();
    snapshot.providers.push(
      providerSnapshot("last", "Third", [quotaRow("last.week", { percentRemaining: 92 })]),
    );
    const h = await loaded(snapshot);
    expect(h.title.show()).toMatchObject({
      label: "OpenAI/Codex 38% · Orchid 12% +1",
      icon: "warning",
    });
    expect(h.title.show()?.title).toContain("Third");
    expect(h.composer.show(props)).toMatchObject({
      label: "OpenAI/Codex 5h 38% left",
      tone: "warning",
    });
    expect(h.composer.show(props)?.title).toMatch(/work.*runs out in/u);
    h.composer.run(props);
    h.title.run();
    expect(h.open).toHaveBeenCalledTimes(2);
    const updated = comparison({ "words.percent": "used" });
    updated.providers[0].rows[0].percentRemaining = 4;
    updated.providers[0].rows[1].account = "other";
    h.emit(changed, { snapshot: { ...updated, revision: 2 } }, { directory: "/one" });
    expect(h.composer.show(props)).toMatchObject({
      icon: "warning",
      tone: "danger",
      label: expect.stringMatching(/work.*5h 96% used$/u),
    });
    h.dispose();
  });

  it.each([3, 4])("alternates %i Limits cards between independent stacks", async (count) => {
    const snapshot = comparison();
    for (const name of ["Poppy", "Rose"].slice(0, count - 2)) {
      snapshot.providers.push(providerSnapshot(name, name, [quotaRow(name + ".week")]));
    }
    const h = await loaded(snapshot);
    h.strip({ ...props, width: 1280 });
    const rows = cardRows(h.status());
    expect(rows).toHaveLength(1);
    const row = rows[0];
    expect(row).toMatchObject({ kind: "row", w: "full", gap: 12, align: "start" });
    expect(row.children).toHaveLength(2);
    for (const stack of row.children!) {
      expect(stack).toMatchObject({ kind: "col", w: 418, gap: 12, shrink: true, minW: 0 });
    }
    const headings = row.children!.map((stack) =>
      stack.children!.map((card) => card.children![0].children![0].text),
    );
    expect(headings).toEqual([
      ["OpenAI/Codex", "Poppy"],
      count === 4 ? ["Orchid", "Rose"] : ["Orchid"],
    ]);
    h.dispose();
  });

  it("keeps a single Limits card full width even in a wide dialog", async () => {
    const h = await loaded(answer("Orchid"));
    h.strip({ ...props, width: 1280 });
    const [row] = cardRows(h.status());
    expect(row).toMatchObject({ kind: "row", children: [{ w: 848, pt: 12 }] });
    expect(named(row, "Orchid")).toBeDefined();
    h.dispose();
  });

  it("fits two Limits cards or stacks them, with totals, checked ages, native dates, a key and refresh progress", async () => {
    const snapshot = comparison({ "colors.warningBelow": 44, "colors.lowBelow": 15 });
    const h = await loaded(snapshot);
    expect(h.dialog.size).toBe("x-large");
    expect(cardRows(h.status())).toHaveLength(2);
    h.strip({ ...props, width: 1280 });
    const tree = h.status();
    expect(tree.h).toBe("full");
    expect(tree.children![1]).toMatchObject({ scrollY: true, shrink: true, grow: 1, minH: 0 });
    expect(named(tree, "Limits")).toMatchObject({ weight: "semibold" });
    expect(tree.children![1].children![0]).toMatchObject({ w: "full", py: 8 });
    for (const text of ["Input 1.20K", "Cached 0", "Output 3.10K"])
      expect(named(tree, text)).toMatchObject({ tabular: true });
    const stacks = cardRows(tree)[0].children!;
    expect(stacks).toMatchObject([{ kind: "col" }, { kind: "col" }]);
    const card = stacks[0].children![0];
    expect(card).toMatchObject({
      w: 418,
      px: 14,
      pt: 12,
      pb: 8,
      gap: 12,
      borderWidth: 1,
      radius: 12,
      fill: "surface-1",
    });
    expect(named(card, "OpenAI/Codex")).toMatchObject({ size: 14, weight: "semibold" });
    expect(named(card, "checked 2 min ago")).toMatchObject({ color: "text-weak" });
    expect(named(card, "Current")).toBeDefined();
    expect(nodes(card).some((node) => node.h === 1 && node.fill === "border-weak")).toBe(true);
    expect(nodes(card).some((node) => node.text?.includes("resets in 3h · monthDayTime"))).toBe(
      true,
    );
    expect(named(stacks[1], "no reset time")).toBeDefined();
    const [first, second] = tracks(card, 8);
    expect(first.w).toEqual(second.w);
    expect(first.children![1]).toMatchObject({
      outline: "surface-1",
      outlineWidth: 1,
      pin: { top: -3 },
      h: 14,
    });
    const labels = nodes(tree)
      .map((node) => node.text)
      .join(" ");
    expect(labels).toMatch(/below 44% left.*below 15% left.*┃ where even use/u);
    expect(labels).toMatch(/Limits.*Cost.*Tokens/u);
    expect(
      nodes(tree.children![1])
        .map((node) => node.text)
        .join(" "),
    ).not.toMatch(/Cost|Tokens/u);
    h.strip({ ...props, width: 640 });
    const narrow = cardRows(h.status());
    expect(narrow).toHaveLength(2);
    expect(named(narrow[0], "OpenAI/Codex")).toBeDefined();
    expect(named(narrow[1], "Orchid")).toBeDefined();
    for (const row of narrow) expect(row.children).toMatchObject([{ kind: "col", pt: 12 }]);
    const refresh = named(tree, "Refresh");
    expect(refresh).toMatchObject({ size: "small", variant: "neutral", loading: false });
    refresh.onPress!();
    expect(named(h.status(), "Refresh")).toMatchObject({ loading: true });
    h.calls[1].fail("disconnected");
    await settle();
    expect(JSON.stringify(h.status())).toContain("disconnected");
    expect(named(h.status(), "OpenAI/Codex")).toBeDefined();
    h.dispose();
  });
});

it("refreshes the open dialog on every width transition even with the strip hidden", async () => {
  const h = await loaded(comparison({ "statusLine.show": false }));
  h.commands.quota.run();
  h.refreshDialog.mockClear();
  for (const width of [1280, 640, 1280]) {
    expect(h.strip({ ...props, width })).toBeNull();
    expect(h.strip({ ...props, width })).toBeNull();
    expect(cardRows(h.status())).toHaveLength(width === 640 ? 2 : 1);
  }
  expect(h.refreshDialog).toHaveBeenCalledTimes(3);
  h.dispose();
});
it("distinguishes shared account prefixes in both pills and retains full tooltips", async () => {
  const snapshot = comparison();
  snapshot.providers[0].rows[0].account = "work-alpha";
  snapshot.providers[0].rows[1].account = "work-bravo";
  const h = await loaded(snapshot);
  expect(h.title.show()?.label).toMatch(/alpha.*bravo/u);
  expect(h.title.show()?.title).toMatch(/work-alpha.*work-bravo/u);
  expect(h.composer.show(props)?.label).toContain("alpha");
  expect(h.composer.show(props)?.title).toContain("work-alpha");
  h.dispose();
});
it("numbers wide account names that collide after trimming to five columns", async () => {
  const snapshot = comparison();
  snapshot.providers[0].rows[0].account = "中文共同甲";
  snapshot.providers[0].rows[1].account = "中文共同乙";
  const h = await loaded(snapshot);
  const title = h.title.show()!;
  const labels = Array.from(title.label.matchAll(/\(([^)]+)\)/gu), (match) => match[1]);
  expect(labels).toEqual(["#1", "#2"]);
  for (const label of labels) expect(columnsOf(label)).toBeLessThanOrEqual(5);
  expect(title.title).toMatch(/中文共同甲.*中文共同乙/u);
  expect(h.composer.show(props)?.label).toContain("(#1)");
  expect(h.composer.show(props)?.title).toContain("中文共同甲");
  h.dispose();
});

it("uses semantic rail names and reserves space for numbered custom collisions", async () => {
  const snapshot = answer("OpenAI");
  for (const [id, label] of [
    ["copilot", "Copilot"],
    ["anthropic", "Claude"],
    ["ext-one", "MMMMMM"],
    ["ext-two", "MMMMMM"],
    ["ext-three", "MMM1"],
  ]) {
    snapshot.providers.push(
      providerSnapshot(id, label, [
        quotaRow(id + ".week", { percentRemaining: 90, window: "week" }),
      ]),
    );
  }
  const h = await loaded(snapshot);
  const groups = h.render({ ...props, width: 52, compact: true })!.children!.slice(1);
  const names = groups.map((group) => group.children![0].text!);
  expect(names.slice(0, 3)).toEqual(["OAI", "GH", "ANT"]);
  expect(new Set(names).size).toBe(groups.length);
  for (const name of names)
    expect(name.length * 8 + 4 * (name.match(/M/gu)?.length ?? 0)).toBeLessThanOrEqual(44);
  expect(groups[1].help).toContain("Copilot");
  h.dispose();
});

it("reserves literal #2 before numbering colliding wide account names", async () => {
  const snapshot = answer("OpenAI");
  snapshot.providers[0].rows = ["#2", "中文共同甲", "中文共同乙"].map((account, i) =>
    quotaRow("openai.week." + i, { account, window: "week", percentRemaining: 74 }),
  );
  const h = await loaded(snapshot);
  const title = h.title.show()!;
  expect(title.label).toBe("OpenAI (#2) 74% · OpenAI (#3) 74% +1");
  expect(title.title).toMatch(/#2.*中文共同甲.*中文共同乙/u);
  h.dispose();
});

it("uses compact aliases for external providers by suffix or display name", async () => {
  const snapshot = answer("OpenAI");
  snapshot.providers = [
    ["ext-a-copilot", "Copilot"],
    ["ext-b-codex", "OpenAI/Codex"],
    ["ext-c-claude", "Claude"],
    ["ext-d", "Gemini"],
    ["ext-team-deepseek", "Research"],
  ].map(([id, name]) =>
    providerSnapshot(id, name, [quotaRow(id + ".week", { percentRemaining: 74, window: "week" })]),
  );
  const h = await loaded(snapshot);
  const groups = h.render({ ...props, width: 52, compact: true })!.children!.slice(1);
  expect(groups.map((group) => group.children![0].text)).toEqual(["GH", "OAI", "ANT", "Gem", "DS"]);
  h.dispose();
});

async function studio(snapshot = comparison()) {
  const app = await loaded(snapshot);
  app.page();
  await settle();
  app.call("settingsSchema").reply({ rules: SETTINGS_SCHEMA, path: "/tmp/settings.jsonc" });
  await settle();
  app.call("settings").reply(snapshot.settings);
  await settle();
  app.call("status").reply({ text: "Local setup report" });
  app.call("noticeList").reply({ notices: [] });
  await settle();
  return app;
}

function sharedWindows() {
  const snapshot = comparison({ "sidebar.rowOrder": { openai: ["openai.week", "openai.short"] } });
  snapshot.providers[0].rows = [
    quotaRow("openai.short", { account: "A", window: "five_hour", percentRemaining: 10 }),
    quotaRow("openai.week", { account: "B", window: "week", percentRemaining: 20 }),
    quotaRow("openai.short", { account: "B", window: "five_hour", percentRemaining: 30 }),
  ];
  return snapshot;
}

describe("Rune Customize", () => {
  it("opens Session tokens from a sample row only in the sidebar preview when the snapshot has no tokens", async () => {
    const snapshot = comparison({ "sidebar.sessionTokens": true });
    delete snapshot.sessionTokens;
    const app = await studio(snapshot);
    const session = keyed(app.page(), "inspect.session.Session");
    expect(named(session, "Session")).toBeDefined();
    expect(named(session, "42 in · 7 out")).toBeDefined();
    expect(snapshot.sessionTokens).toBeUndefined();
    expect(nodes(app.render()).some((node) => node.text === "Session")).toBe(false);
    session.onPress!();
    const inspector = keyed(app.page(), "inspector");
    expect(named(inspector, "Session tokens")).toBeDefined();
    for (const key of ["words.sessionTokens", "colors.label", "colors.value"])
      expect(keyed(inspector, key)).toBeDefined();
    expect(named(app.actions(), "Save").disabled).toBe(true);
    keyed(inspector, "sidebar.sessionTokens").onChange!({ checked: false });
    expect(nodes(app.page()).some((node) => node.key === "inspect.session.Session")).toBe(false);
    app.dispose();
  });

  it("keeps Customize controls in a native card with its heading and navigation above the rows", async () => {
    const app = await studio();
    const inspector = () => keyed(app.page(), "inspector");
    const studioRows = () =>
      nodes(keyed(app.page(), "studio")).filter((n) => n.kind === "settingsRow");
    const card = () => keyed(inspector(), "inspector.rows");
    expect(studioRows().some((n) => n.title === "Edit element" || n.title === "Customize")).toBe(
      false,
    );
    expect(card().kind).toBe("settingsList");
    expect(card().children!.map((n) => n.id)).toEqual(studioRows().map((n) => n.id));
    expect(card().children![0].title).toBe("Show");
    expect(keyed(card(), "preset.layout")).toBeDefined();
    expect(keyed(card(), "preset.words")).toBeDefined();
    expect(named(inspector().children![0], "Sidebar")).toBeDefined();
    named(app.page(), "Edit title").onPress!();
    expect(keyed(card(), "colors.title")).toBeDefined();
    named(inspector().children![0], "← Overview").onPress!();
    const bar = nodes(app.page()).find((n) => n.key?.startsWith("inspect.bar."))!;
    bar.onPress!();
    expect(named(inspector().children![0], "Progress bar")).toBeDefined();
    named(inspector().children![0], "← Overview").onPress!();
    named(app.page(), "All colors").onPress!();
    expect(named(inspector().children![0], "All colors")).toBeDefined();
    expect(named(inspector().children![0], "← Overview")).toBeDefined();
    expect(card().children!.every((n) => n.kind === "settingsRow")).toBe(true);
    const ids = card().children!.map((n) => n.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(nodes(app.page("studio")).find((n) => n.id === "studio")?.title).toBe("Show");
    app.dispose();
  });

  it("sizes keyboard frames for expanded providers, quota rows, dividers and compact providers", async () => {
    const app = await studio();
    named(app.page(), "+ Divider").onPress!();
    const frames = () =>
      nodes(app.page())
        .filter((node) => node.kind === "frame")
        .map((node) => node.w);
    expect(frames()).toEqual(Array(6).fill("full"));
    keyed(app.page(), "flip").onPress!();
    expect(frames()).toEqual([80, 80]);
    app.dispose();
  });

  it("moves a shared row in saved order even if the first account lacks a window", async () => {
    const app = await studio(sharedWindows());
    const account = () => keyed(app.page(), "drop.provider.openai (B)");
    const values = () =>
      nodes(account())
        .filter((node) => node.text?.endsWith("%"))
        .map((node) => node.text);
    expect(values()).toEqual(["20%", "30%"]);
    const source = nodes(account()).find((node) => node.data === "row:openai.short")!;
    keyed(account(), "drop.row.openai (B).openai.week").onDrop!({
      group: source.group,
      data: source.data,
      placement: "before",
    });
    expect(values()).toEqual(["30%", "20%"]);
    named(app.actions(), "Save").onPress!();
    expect(app.call("saveSettings").input).toEqual({
      patch: { sidebar: { rowOrder: { openai: ["openai.short", "openai.week"] } } },
    });
    app.dispose();
  });

  it("leaves the divider inspector when inserting before the selected slot", async () => {
    const app = await studio(comparison({ "sidebar.providerOrder": ["openai", "---", "other"] }));
    keyed(app.page(), "divider.1").onPress!();
    expect(named(app.page(), "Remove divider")).toBeDefined();
    named(app.page(), "+ Divider").onPress!();
    expect(keyed(app.page(), "sidebar.show").checked).toBe(true);
    expect(nodes(app.page()).some((node) => node.text === "Remove divider")).toBe(false);
    keyed(app.page(), "divider.2").onPress!();
    named(app.page(), "Remove divider").onPress!();
    expect(keyed(app.page(), "divider.0")).toBeDefined();
    expect(nodes(app.render()).filter((node) => node.kind === "divider")).toHaveLength(1);
    app.dispose();
  });

  it("keeps account-specific node keys and mounts a single rename editor for a shared row", async () => {
    const app = await studio(sharedWindows());
    const account = (name: string) => keyed(app.page(), "drop.provider.openai (" + name + ")");
    const keys = () =>
      [...nodes(account("A")), ...nodes(account("B"))].flatMap((node) =>
        node.key ? [node.key] : [],
      );
    expect(new Set(keys()).size).toBe(keys().length);
    const choose = (name: string) =>
      nodes(account(name)).find(
        (node) => node.key?.startsWith("inspect.label.") && node.key.endsWith("openai.short"),
      )!.onPress!();
    choose("B");
    const fields = (name: string) => nodes(account(name)).filter((node) => node.editor);
    expect(fields("A")).toHaveLength(0);
    expect(fields("B")).toHaveLength(1);
    const editor = fields("B")[0];
    editor.editor!.type("Shared name");
    expect(named(account("A"), "Shared name")).toBeDefined();
    choose("A");
    expect(fields("A")).toHaveLength(1);
    expect(fields("B")).toHaveLength(0);
    expect(fields("A")[0].key).not.toBe(editor.key);
    expect(fields("A")[0].editor).not.toBe(editor.editor);
    expect(new Set(keys()).size).toBe(keys().length);
    app.dispose();
  });

  it("gives insert and restore controls separate drag grips and disables a full divider tray", async () => {
    const app = await studio();
    function grip(key: string) {
      const drag = keyed(app.page(), "drag." + key);
      expect(drag.kind).toBe("dragItem");
      expect(named(drag, "⠿")).toBeDefined();
      expect(nodes(drag).some((node) => node.onPress || node.onChange)).toBe(false);
      return drag;
    }
    expect(grip("insert").disabled).toBe(false);
    named(app.page(), "+ Divider").onPress!();
    named(app.page(), "+ Divider").onPress!();
    expect(grip("insert").disabled).toBe(true);
    expect(named(app.page(), "+ Divider").disabled).toBe(true);
    keyed(app.page(), "hidden.provider").onDrop!({ group: "provider", data: "provider:other" });
    grip("provider:other");
    keyed(app.page(), "restore.other").onPress!();
    keyed(app.page(), "hidden.row.openai").onDrop!({
      group: "row:openai",
      data: "row:openai.week",
    });
    grip("row:openai.week");
    expect(keyed(app.page(), "editor.sidebar.openai.week").checked).toBe(false);
    app.dispose();
  });

  it("reverts the live panel, rail and strip when the settings page closes without saving", async () => {
    const app = await studio(comparison({ "statusLine.detail": "full" }));
    keyed(app.page("layout.bar"), "layout.bar").onChange!({ value: "rounded-blocks" });
    const radii = () =>
      [
        app.render(),
        app.render({ ...props, compact: true }),
        app.strip({ ...props, width: 800 }),
      ].map((tree) => tracks(tree)[0].radius);
    expect(radii()).toEqual([3, 3, 3]);
    expect(tracks(app.page())[0].radius).toBe(3);
    await vi.advanceTimersByTimeAsync(3000);
    expect(radii()).toEqual([3, 3, 3]);
    app.closeSettings();
    await vi.advanceTimersByTimeAsync(3000);
    expect(radii()).toEqual([1, 1, 1]);
    app.page();
    await settle();
    expect(radii()).toEqual([3, 3, 3]);
    named(app.actions(), "Discard").onPress!();
    named(app.actions(), "Discard").onPress!();
    expect(radii()).toEqual([1, 1, 1]);
    expect(app.calls.some((call) => call.method === "saveSettings")).toBe(false);
    app.dispose();
  });

  it("opens a search hit once, keeps manual navigation and distinguishes minimization from closing", async () => {
    const app = await studio();
    expect(app.settings.entries.find((entry) => entry.id === "studio")?.keywords).toContain(
      "divider",
    );
    const target = "layout.evenUse";
    keyed(app.page(target), target).onChange!({ checked: false });
    named(app.page(target), "← Overview").onPress!();
    expect(keyed(app.page(target), "sidebar.show").checked).toBe(true);
    keyed(app.page(target), "sidebar.show").onChange!({ checked: false });
    app.visibility.emit(false);
    app.closeSettings();
    await vi.advanceTimersByTimeAsync(3000);
    expect(app.render()).toBeNull();
    app.visibility.emit(true);
    await vi.advanceTimersByTimeAsync(3000);
    expect(app.render()).not.toBeNull();
    app.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("uses native, scoped drag payloads, respecting hidden and offline slots and row owners", async () => {
    const app = await studio(
      comparison({ "sidebar.providerOrder": ["openai", "offline", "other"] }),
    );
    const drop = (
      source: string,
      target: string,
      placement: "before" | "inside" | "after" = "inside",
    ) => {
      const page = app.page();
      const drag = keyed(page, "drag." + source);
      const zone = keyed(page, target);
      expect(drag.kind).toBe("dragItem");
      expect(zone.kind).toBe("dropZone");
      zone.onDrop!({ data: drag.data, group: drag.group, placement });
    };
    expect(
      named(app.page(), "Saved while offline: offline (keeps its spot when back)"),
    ).toBeDefined();
    expect(keyed(app.page(), "drag.provider:other").group).toBe("provider");
    expect(keyed(app.page(), "drag.row:openai.week").group).toBe("row:openai");
    drop("row:openai.week", "drop.row.other.other.week");
    expect(named(app.actions(), "Save").disabled).toBe(true);
    drop("row:openai.week", "drop.row.openai.openai.short", "before");
    expect(
      nodes(app.render())
        .filter((n) => n.text?.endsWith("%"))
        .map((n) => n.text),
    ).toEqual(["82%", "38%", "12%"]);
    drop("provider:openai", "drop.provider.other", "after");
    expect(
      nodes(app.render())
        .filter((n) => n.text?.endsWith("%"))
        .map((n) => n.text),
    ).toEqual(["12%", "82%", "38%"]);
    drop("provider:other", "hidden.provider");
    expect(JSON.stringify(app.render())).not.toContain("Orchid");
    drop("provider:other", "drop.provider.openai");
    expect(named(app.render()!, "Orchid")).toBeDefined();
    drop("row:openai.short", "hidden.row.openai");
    expect(JSON.stringify(app.render())).not.toContain("38%");
    keyed(app.page(), "editor.sidebar.openai.short").onChange!({ checked: true });
    expect(named(app.render()!, "38%")).toBeDefined();
    named(app.actions(), "Save").onPress!();
    expect(app.call("saveSettings").input).toEqual({
      patch: {
        sidebar: {
          providerOrder: ["other", "offline", "openai"],
          rowOrder: { openai: ["openai.week", "openai.short"] },
        },
      },
    });
    app.dispose();
  });

  it("inserts independent dividers, drags, colors and removes them, then discards", async () => {
    const app = await studio();
    const lines = () => nodes(app.render()).filter((node) => node.kind === "divider");
    named(app.page(), "+ Divider").onPress!();
    expect(lines()).toHaveLength(1);
    keyed(app.page(), "drop.provider.other").onDrop!({
      group: "provider",
      data: keyed(app.page(), "drag.divider:0").data,
      placement: "before",
    });
    expect(keyed(app.page(), "divider.1")).toBeDefined();
    keyed(app.page(), "drop.provider.openai").onDrop!({
      group: "provider",
      data: keyed(app.page(), "drag.insert").data,
      placement: "before",
    });
    expect(lines()).toHaveLength(2);
    keyed(app.page(), "divider.2").onPress!();
    keyed(app.page(), "colors.separator.hex").editor!.type("#aabbcc");
    expect(lines().map((node) => node.color)).toEqual([{ hex: "#aabbcc" }, { hex: "#aabbcc" }]);
    named(app.page(), "Remove divider").onPress!();
    expect(lines()).toHaveLength(1);
    named(app.actions(), "Discard").onPress!();
    named(app.actions(), "Discard").onPress!();
    expect(lines()).toHaveLength(0);
    app.dispose();
  });

  it("keeps simulation visual for external accounts and routes clicks to individual inspectors", async () => {
    const snapshot = comparison();
    snapshot.providers.push(
      providerSnapshot("ext-work", "Partner", [
        quotaRow("ext-work.first.week", { account: "Team", window: "week", percentRemaining: 67 }),
      ]),
    );
    const app = await studio(snapshot);
    expect(JSON.stringify(app.page())).not.toContain("Saved while offline");
    for (const [mode, value] of [
      ["Warning", "35%"],
      ["Low", "10%"],
      ["Error", "Timed out"],
      ["Live", "67%"],
    ]) {
      keyed(app.page(), "preview." + mode).onPress!();
      const block = keyed(app.page(), "drop.provider.ext-work.first");
      expect(named(block, value)).toBeDefined();
      expect(named(app.render()!, "67%")).toBeDefined();
      expect(named(app.actions(), "Save").disabled).toBe(true);
    }
    keyed(app.page(), "inspect.account.ext-work.first").onPress!();
    expect(keyed(app.page(), "colors.account")).toBeDefined();
    expect(nodes(app.page()).some((node) => node.key === "layout.bar")).toBe(false);
    keyed(app.page(), "inspect.label.ext-work.first.week").onPress!();
    const label = keyed(app.page(), "editor.sidebar.ext-work.first.week.name").editor!;
    await settle();
    expect(label.Focused()).toBe(true);
    label.type("My weekly limit");
    expect(named(app.render()!, "My weekly limit")).toBeDefined();
    label.type("");
    label.Submitted.emit("");
    expect(keyed(app.page(), "inspect.label.ext-work.first.week")).toBeDefined();
    expect(named(app.actions(), "Save").disabled).toBe(true);
    app.dispose();
  });

  it("switches to the compact rail, chooses its window, reorders and restores providers independently", async () => {
    const app = await studio();
    const rail = () => app.render({ ...props, compact: true })!;
    expect(named(app.page(), "▾ Quota left")).toBeDefined();
    keyed(app.page(), "flip").onPress!();
    expect(named(app.page(), "▸ Quota")).toBeDefined();
    keyed(app.page(), "inspect.provider.openai").onPress!();
    keyed(app.page(), "editor.collapsed.openai.window").onChange!({ value: "week" });
    expect(named(rail(), "82%")).toBeDefined();
    keyed(app.page(), "editor.collapsed.openai.week.up").onPress!();
    keyed(app.page(), "drop.provider.other").onDrop!({
      group: "provider",
      data: "provider:openai",
      placement: "after",
    });
    expect(
      nodes(rail())
        .filter((n) => n.text?.endsWith("%"))
        .map((n) => n.text),
    ).toEqual(["12%", "82%"]);
    keyed(app.page(), "hidden.provider").onDrop!({ group: "provider", data: "provider:other" });
    expect(JSON.stringify(rail())).not.toContain("12%");
    keyed(app.page(), "restore.other").onPress!();
    expect(named(rail(), "12%")).toBeDefined();
    keyed(app.page(), "collapsed.runsOut").onChange!({ checked: true });
    keyed(app.page(), "flip").onPress!();
    expect(named(app.page(), "▾ Quota left")).toBeDefined();
    named(app.actions(), "Save").onPress!();
    expect(app.call("saveSettings").input).toEqual({
      patch: {
        collapsed: {
          window: { openai: "week" },
          rowOrder: { openai: ["openai.week", "openai.short"] },
          providerOrder: ["other", "openai"],
          runsOut: true,
        },
      },
    });
    app.dispose();
  });

  it("selects and moves status pills horizontally, previews and recolors overflow without paging the desktop", async () => {
    const app = await studio();
    keyed(app.page(), "surface.statusLine").onPress!();
    expect(nodes(app.page()).some((n) => n.kind === "dropZone")).toBe(false);
    keyed(app.page(), "pill.openai").onPress!();
    keyed(app.page(), "editor.statusLine.openai.down").onPress!();
    const strip = () => app.strip({ ...props, width: 800 })!;
    expect(
      nodes(strip())
        .filter((n) => n.text?.endsWith("%"))
        .map((n) => n.text),
    ).toEqual(["12%", "38%"]);
    keyed(app.page(), "overflow").onChange!({ checked: true });
    nodes(app.page()).find((node) => node.label === "Previous providers")!.onPress!();
    keyed(app.page(), "colors.arrows.hex").editor!.type("#aa1122");
    expect(named(app.page(), "‹").color).toEqual({ hex: "#aa1122" });
    expect(nodes(strip()).some((n) => n.label === "Previous providers")).toBe(false);
    named(app.actions(), "Discard").onPress!();
    named(app.actions(), "Discard").onPress!();
    expect(
      nodes(strip())
        .filter((n) => n.text?.endsWith("%"))
        .map((n) => n.text),
    ).toEqual(["38%", "12%"]);
    app.dispose();
  });

  it("shows the simulated color even when pace or equal thresholds give a different level", async () => {
    const app = await studio(
      comparison({ "colors.levelBy": "pace", "colors.lowBelow": 20, "colors.warningBelow": 20 }),
    );
    const live = JSON.stringify(app.render());
    for (const [mode, fill] of [
      ["Warning", "status-warning"],
      ["Low", "status-danger-strong"],
    ]) {
      keyed(app.page(), "preview." + mode).onPress!();
      expect(tracks(app.page())[0].children![0].fill).toBe(fill);
      expect(JSON.stringify(app.render())).toBe(live);
      expect(named(app.actions(), "Save").disabled).toBe(true);
    }
    app.dispose();
  });

  it("dispatches the draft's plain sentences and seconds through the real host Toast service", async () => {
    const app = await studio();
    keyed(app.page(), "surface.toast").onPress!();
    keyed(app.page(), "toast.seconds").editor!.type("6");
    keyed(app.page(), "choose.provider").onChange!({ value: "openai" });
    keyed(app.page(), "editor.toast.openai.week.name").editor!.type("My week");
    const sentence = nodes(app.page()).find((node) => node.text?.includes("My week"))!.text!;
    expect(tracks(app.page())).toHaveLength(0);
    named(app.page(), "Test toast").onPress!();
    expect(app.show).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Quota",
        description: expect.stringContaining(sentence),
        duration: 6,
      }),
    );
    expect(app.calls.map((c) => c.method)).not.toContain("saveSettings");
    await vi.advanceTimersByTimeAsync(6000);
    expect(app.show.mock.results[0].value.Dismiss).toHaveBeenCalledOnce();
    app.dispose();
  });

  it("renders every color role and previews a custom value and theme reset on all three live surfaces", async () => {
    const app = await studio(comparison({ "statusLine.detail": "full" }));
    named(app.page(), "All colors").onPress!();
    const roles = [
      "good",
      "warning",
      "low",
      "empty",
      "title",
      "provider",
      "account",
      "label",
      "percent",
      "reset",
      "value",
      "error",
      "statusName",
      "separator",
      "arrows",
    ];
    for (const [index, role] of roles.entries()) {
      const color = "#ab" + String(index).padStart(4, "0");
      keyed(app.page(), "colors." + role + ".hex").editor!.type(color);
      expect(JSON.stringify(app.page())).toContain('"hex":"' + color + '"');
    }
    const surfaces = () => [
      app.render(),
      app.render({ ...props, compact: true }),
      app.strip({ ...props, width: 800 }),
    ];
    for (const tree of surfaces()) expect(JSON.stringify(tree)).toContain("#ab0008");
    named(app.page(), "Reset to OpenCode theme").onPress!();
    for (const tree of surfaces()) expect(JSON.stringify(tree)).not.toContain("#ab0008");
    expect(named(app.actions(), "Save").disabled).toBe(true);
    app.dispose();
  });

  it("falls back to keyboard, buttons and a colored line when optional host helpers are missing", async () => {
    const app = await studio();
    delete app.ui.dragItem;
    delete app.ui.dropZone;
    delete app.ui.divider;
    const frame = nodes(keyed(app.page(), "studio")).find((node) => node.kind === "frame")!;
    frame.onKey!({ keyName: "alt+ArrowDown" });
    expect(
      nodes(app.render())
        .filter((n) => n.text?.endsWith("%"))
        .map((n) => n.text),
    ).toEqual(["12%", "38%", "82%"]);
    delete app.ui.frame;
    keyed(app.page(), "inspect.provider.other").onPress!();
    keyed(app.page(), "editor.sidebar.other.down").onPress!();
    expect(
      nodes(app.render())
        .filter((n) => n.text?.endsWith("%"))
        .map((n) => n.text),
    ).toEqual(["38%", "82%", "12%"]);
    named(app.page(), "+ Divider").onPress!();
    expect(nodes(app.render()).some((n) => n.kind === "box" && n.h === 1 && n.w === "full")).toBe(
      true,
    );
    app.dispose();
  });
});
