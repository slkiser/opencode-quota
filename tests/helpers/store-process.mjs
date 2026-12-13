// A real Node process running the built store. The parent controls the provider and clock over
// IPC. Every worker loads the file before any is told to refresh, so startup reads cannot help.
import { once } from "node:events";
import { createQuotaStore } from "../../dist/core/store.js";
import { anthropicProvider } from "../../dist/providers/anthropic.js";

const [, , file, id] = process.argv;
let now = 0;
let calls = 0;
let reply;
const provider = {
  id,
  label: id,
  minIntervalMs: id === "anthropic" ? anthropicProvider.minIntervalMs : undefined,
  identity: async () => ({ key: "shared-login", persist: true }),
  async fetch() {
    calls++;
    if (reply === "hold") {
      process.send("fetching");
      await once(process, "message");
    }
    if (reply === "limited") {
      return {
        rows: [],
        error: { code: "rate_limited", status: 429, retryAtMs: now + 600_000 },
        debug: [],
      };
    }
    return {
      rows: [
        {
          id: id + ".weekly",
          providerId: id,
          label: "Weekly",
          type: "quota",
          method: "remote_api",
          authority: "provider_reported",
          prominence: "primary",
          percentRemaining: 73,
        },
      ],
      debug: [],
    };
  },
};
const store = createQuotaStore({
  source: async () => ({ providers: [provider], minIntervalMs: 30_000 }),
  file,
  now: () => now,
});
await store.snapshot({ refresh: false });
process.send("ready");
for (;;) {
  const [request] = await once(process, "message");
  now = request.now;
  reply = request.reply;
  const snapshot = await store.refresh({ reason: request.reason });
  process.send({ calls, check: snapshot.providers[0] });
}
