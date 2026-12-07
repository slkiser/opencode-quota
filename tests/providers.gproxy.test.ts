/**
 * GProxy as a standard OpenCode API-key provider: one gateway whose `baseURL`, optional `apiKey`
 * and `quotaMode` live in the OpenCode config files that count for the session — the native
 * `providers.gproxy.settings`, or the legacy `provider.gproxy.options` — and the usage reply
 * through fake HTTP. `quotaMode` selects the one display layout: the provider summary
 * (`provider`, the default) or one account-level source per open credential (`accounts`). Every
 * test enrolls the provider via `enabledProviders` and reads the rows the way the store gets
 * them; no private file and no second connection exist anywhere.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { AxiosError, AxiosHeaders, type AxiosAdapter, type CreateAxiosDefaults } from "axios";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { z } from "zod";

import { loadProviderSource } from "../src/core/provider-source.js";
import { createQuotaStore } from "../src/core/store.js";
import type { QuotaRow } from "../src/core/types.js";
import type { QuotaProvider } from "../src/lib/entries.js";
import { buildQuotaExportFromSnapshot } from "../src/lib/quota-export.js";
import { gproxyProvider } from "../src/providers/gproxy.js";
import { defaultSettings } from "../src/settings/index.js";
import { NO_PROJECT_DIRECTORY } from "./helpers/opencode-folders.js";
import { fetchRows, keyLogin, useProviderWorld } from "./helpers/provider-fetch.js";

const world = useProviderWorld();

/** The fake transport boundary: every test answers through `fakeHttp`, and without one it fails closed. */
const adapter = vi.hoisted(() => vi.fn<AxiosAdapter>());

// Only the Axios adapter is fake. The real client, its interceptors, the response transform, the
// usage schema, the config and key resolvers and the whole provider run their real code; the
// default answer keeps any call without a fixture away from the network.
vi.mock("axios", async (importOriginal) => {
  const actual = await importOriginal<typeof import("axios")>();
  return {
    ...actual,
    default: {
      ...actual.default,
      create: (config?: CreateAxiosDefaults) => actual.default.create({ ...config, adapter }),
    },
  };
});

beforeEach(() => {
  adapter.mockReset();
  adapter.mockRejectedValue(new Error("gproxy test: no HTTP fixture"));
});

/** One gateway's settings as the OpenCode config files hold them. */
type GproxySettings = {
  baseURL?: string;
  apiKey?: string | null;
  quotaMode?: "provider" | "accounts" | string;
};

/** Writes the native `providers.gproxy.settings` entry of the global `opencode.json`. */
function writeNativeConfig(settings: GproxySettings): void {
  writeRawSettings(settings as Record<string, unknown>);
}

/** Writes any settings shape — including the non-string values the invalid matrices check. */
function writeRawSettings(settings: Record<string, unknown>): void {
  world.writeConfigFile("opencode.json", JSON.stringify({ providers: { gproxy: { settings } } }));
}

/** The single gateway most tests configure: the trusted URL and its key. */
function conn(overrides: Partial<GproxySettings> = {}): void {
  writeNativeConfig({
    baseURL: "https://gproxy.example/codex/v1",
    apiKey: "gk-test",
    ...overrides,
  });
}

/** Writes the legacy `provider.gproxy.options` entry, only for the legacy tests. */
function writeLegacyConfig(options: GproxySettings): void {
  world.writeConfigFile("opencode.json", JSON.stringify({ provider: { gproxy: { options } } }));
}

/** Writes a config file at an arbitrary path below the world root and returns it. */
function writeConfigAtPath(relativePath: string, content: string): string {
  const path = join(world.root, relativePath);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
  return path;
}

/** One credential and its cycles, with an optional label. */
function credential(id: string, cycles: unknown[], label: string | null = null): unknown {
  return { credential: { id, label }, cycles };
}

/** One open or closed quota cycle with a sample. */
function cycle(
  windowId: string,
  usedPercent: string | null,
  endsAtMs: number | null = null,
  closedAtMs: number | null = null,
): unknown {
  return { windowId, closedAtMs, endsAtMs, sample: usedPercent === null ? null : { usedPercent } };
}

/** The provider's fetch as the store gets it, always enrolling the provider. */
function fetchEnrolled(config: Record<string, unknown> = {}) {
  return fetchRows(gproxyProvider, { enabledProviders: ["gproxy"], ...config });
}

/** The provider's raw fetch result for one folder, always enrolling the provider. */
async function fetchAt(directory: string, config: Record<string, unknown> = {}) {
  return gproxyProvider.fetch({
    locationDirectory: directory,
    config: { requestTimeoutMs: 5_000, enabledProviders: ["gproxy"], ...config },
  } as never);
}

/**
 * The provider's raw fetch result with the context `fetchRows` uses. The rows alone don't carry
 * the logins, so the naming tests read `result.accounts` directly.
 */
function fetchResult(config: Record<string, unknown> = {}) {
  return fetchAt(NO_PROJECT_DIRECTORY, config);
}

/** id, account, label, type, value (percent or text) and reset time. */
function rowSummary(rows: QuotaRow[]) {
  return rows.map((row) => [
    row.id,
    row.account ?? null,
    row.label,
    row.type,
    row.percentRemaining ?? row.text ?? null,
    row.resetsAt ?? null,
  ]);
}

/** One expected `rowSummary` entry: [id, account, label, type, value, resetsAt]. */
function expectedRow(
  account: string | null,
  value: number | string | null,
  fields: { id?: string; label?: string; resetsAt?: string | null } = {},
) {
  return [
    fields.id ?? "gproxy.window.codex_7d",
    account,
    fields.label ?? "codex_7d",
    "quota",
    value,
    fields.resetsAt ?? null,
  ];
}

/** The seven row fields the layout assertions check, mapped once. */
function observedRows(rows: readonly QuotaRow[]) {
  return rows.map((quotaRow) => ({
    id: quotaRow.id,
    account: quotaRow.account ?? null,
    label: quotaRow.label,
    type: quotaRow.type,
    percentRemaining: quotaRow.percentRemaining ?? null,
    text: quotaRow.text ?? null,
    resetsAt: quotaRow.resetsAt ?? null,
  }));
}

/** A store over the real gproxyProvider: the world's temp folders and a fixed clock. */
function createTestStore(providers: readonly QuotaProvider[] = [gproxyProvider]) {
  const loaded = {
    path: "settings.jsonc",
    exists: true,
    settings: defaultSettings(),
    issues: [],
    fromFile: [],
    notRead: [],
  };
  const host = {
    client: {} as never,
    workspaceRoot: world.root,
    locationDirectory: world.root,
    settings: () => loaded,
    providers: () => providers,
  };
  return createQuotaStore({
    source: () => loadProviderSource(host),
    file: null,
    now: () => Date.parse("2026-06-01T00:00:00.000Z"),
    log: () => {},
  });
}

type FakeReply = Response | unknown;

/** What the adapter saw of one request: its URL, method, headers and redirect cap. */
type ObservedRequest = {
  url: string;
  method: string;
  headers: Record<string, string>;
  maxRedirects: number | undefined;
};

/**
 * Answers every adapter call with `reply(url, init)`: a Response with its own status, headers and
 * text body, anything else as a JSON 200 body. Returns the observable mock, whose calls are
 * `[url, init]`. A non-2xx reply rejects with a real AxiosError carrying the response; a body past
 * the client's `maxContentLength` rejects with ERR_BAD_RESPONSE and no response, like the real
 * http adapter does. A plain fixture goes out as JSON text, and the text is parsed back only when
 * it is JSON, the way Axios' silent JSON parsing does.
 */
function fakeHttp(reply: (url: string, init: ObservedRequest) => FakeReply | Promise<FakeReply>) {
  const httpMock = vi.fn(async (url: string, init: ObservedRequest) => {
    const answer = await reply(url, init);
    const body = answer instanceof Response ? await answer.text() : JSON.stringify(answer);
    const status = answer instanceof Response ? answer.status : 200;
    const statusText = answer instanceof Response ? answer.statusText : "OK";
    const headers: Record<string, string> =
      answer instanceof Response
        ? Object.fromEntries(answer.headers.entries())
        : { "content-type": "application/json" };
    return { body, headers, status, statusText };
  });
  adapter.mockImplementation(async (config) => {
    const init: ObservedRequest = {
      url: config.url ?? "",
      method: config.method?.toUpperCase() ?? "",
      headers: Object.fromEntries(
        Object.entries(config.headers ? config.headers.toJSON(true) : {}).map(([name, value]) => [
          name,
          String(value),
        ]),
      ),
      maxRedirects: config.maxRedirects,
    };
    const { body, headers, status, statusText } = await httpMock(init.url, init);
    const responseHeaders = new AxiosHeaders(headers);
    const maxContentLength = config.maxContentLength ?? Number.POSITIVE_INFINITY;
    if (Buffer.byteLength(body) > maxContentLength) {
      throw new AxiosError(
        "maxContentLength size of exceeded",
        AxiosError.ERR_BAD_RESPONSE,
        config,
      );
    }
    if (status < 200 || status >= 300) {
      throw new AxiosError(
        `Request failed with status code ${status}`,
        status < 400 ? AxiosError.ERR_BAD_RESPONSE : AxiosError.ERR_BAD_REQUEST,
        config,
        undefined,
        { data: body, headers: responseHeaders, status, statusText, config },
      );
    }
    let data: unknown = body;
    try {
      data = JSON.parse(body);
    } catch {
      // Axios keeps the raw text for a body that is not JSON; the schema then rejects it.
    }
    return { data, headers: responseHeaders, status, statusText, config };
  });
  return httpMock;
}

describe("gproxy provider", () => {
  it("sends nothing when the provider is not enrolled", async () => {
    conn();
    const http = fakeHttp(() => credential("work", [cycle("codex_7d", "24")], "Work"));

    const fetched = await fetchEnrolled({ enabledProviders: [] });

    expect(fetched.error).toMatchObject({ code: "not_configured" });
    expect(fetched.rows).toEqual([]);
    expect(http).not.toHaveBeenCalled();
  });

  it.each([
    {
      baseURL: "https://gproxy.example/codex/v1",
      expectedURL: "https://gproxy.example/admin/api/credentials/usage?enabled=true",
    },
    {
      baseURL: "http://gateway.internal:8080/v1?old=1#fragment",
      expectedURL: "http://gateway.internal:8080/admin/api/credentials/usage?enabled=true",
    },
    {
      baseURL: "https://gateway.internal:8443/v1",
      expectedURL: "https://gateway.internal:8443/admin/api/credentials/usage?enabled=true",
    },
  ])("sends the observed request for the baseURL $baseURL", async ({ baseURL, expectedURL }) => {
    writeNativeConfig({ baseURL, apiKey: "gk-test" });
    const http = fakeHttp(() => [credential("work", [cycle("codex_7d", "24")], "Work")]);

    const fetched = await fetchEnrolled();

    expect(fetched.error).toBeUndefined();
    expect(http).toHaveBeenCalledTimes(1);

    // An independent schema checks the observed request; the expected URL is a literal table
    // entry, never built the way production builds it. The fixed usage path replaces whatever
    // the baseURL's path, query or fragment carried. The key stays a separate Bearer header,
    // not a network Basic Auth, and the client never follows a redirect.
    const [url, init] = http.mock.calls[0];
    const headers = new Headers(init.headers);
    z.object({
      url: z.literal(expectedURL),
      method: z.literal("GET"),
      authorization: z.literal("Bearer gk-test"),
      accept: z.literal("application/json"),
      maxRedirects: z.literal(0),
    }).parse({
      url,
      method: init.method,
      authorization: headers.get("Authorization"),
      accept: headers.get("Accept"),
      maxRedirects: init.maxRedirects,
    });
  });

  it("refuses a userinfo URL before any request, as the old fetch transport did", async () => {
    writeNativeConfig({
      baseURL: "http://user:pass@gateway.internal:8080/v1",
      apiKey: "gk-test",
    });
    const http = fakeHttp(() => [credential("work", [cycle("codex_7d", "24")], "Work")]);

    const fetched = await fetchEnrolled();

    // The request interceptor re-runs the old transport's URL acceptance: a URL with credentials
    // is refused with a plain TypeError, which the kept vocabulary reads as `network`, and the
    // adapter never runs — the userinfo never becomes Basic auth and the key never rides along.
    z.object({
      error: z.object({ code: z.literal("network") }),
      rows: z.tuple([]),
      adapterCalls: z.literal(0),
      httpCalls: z.literal(0),
    }).parse({
      error: fetched.error,
      rows: fetched.rows,
      adapterCalls: adapter.mock.calls.length,
      httpCalls: http.mock.calls.length,
    });
  });

  describe("standard configuration", () => {
    it.each([
      {
        name: "no config file exists",
        setup: () => {},
      },
      {
        name: "the settings have no baseURL",
        setup: () => writeNativeConfig({ apiKey: "gk-test" }),
      },
      {
        name: "the baseURL is empty",
        setup: () => writeNativeConfig({ baseURL: "", apiKey: "gk-test" }),
      },
      {
        name: "the baseURL is whitespace-only",
        setup: () => writeNativeConfig({ baseURL: " \t ", apiKey: "gk-test" }),
      },
      {
        name: "the baseURL is null",
        setup: () => writeRawSettings({ baseURL: null, apiKey: "gk-test" }),
      },
      {
        name: "the baseURL is a number",
        setup: () => writeRawSettings({ baseURL: 7, apiKey: "gk-test" }),
      },
      {
        name: "the baseURL is not a url",
        setup: () => writeNativeConfig({ baseURL: "not a url", apiKey: "gk-test" }),
      },
      {
        name: "the baseURL cannot carry the usage path",
        setup: () => writeNativeConfig({ baseURL: "data:text/plain,hello", apiKey: "gk-test" }),
      },
      {
        name: "the config file does not parse",
        setup: () => world.writeConfigFile("opencode.json", "{"),
      },
      {
        name: "the providers entry is not an object",
        setup: () =>
          world.writeConfigFile("opencode.json", JSON.stringify({ providers: { gproxy: 7 } })),
      },
    ])("asks nothing when $name", async ({ setup }) => {
      setup();
      const http = fakeHttp(() => []);

      const fetched = await fetchEnrolled();

      z.object({
        error: z.object({ code: z.literal("not_configured") }),
        rows: z.tuple([]),
        calls: z.literal(0),
      }).parse({
        error: fetched.error,
        rows: fetched.rows,
        calls: http.mock.calls.length,
      });
    });
  });

  describe("legacy provider.gproxy.options", () => {
    it("reads the gateway from the legacy entry", async () => {
      writeLegacyConfig({ baseURL: "https://legacy.example/codex/v1", apiKey: "gk-legacy" });
      const http = fakeHttp(() => [credential("work", [cycle("codex_7d", "24")], "Work")]);

      const fetched = await fetchEnrolled();

      const [url, init] = http.mock.calls[0] ?? [];
      z.object({
        calls: z.literal(1),
        url: z.literal("https://legacy.example/admin/api/credentials/usage?enabled=true"),
        authorization: z.literal("Bearer gk-legacy"),
        error: z.undefined().optional(),
        rows: z.tuple([
          z.object({
            account: z.literal("GProxy"),
            percentRemaining: z.literal(76),
            text: z.undefined().optional(),
          }),
        ]),
      }).parse({
        calls: http.mock.calls.length,
        url,
        authorization: new Headers(init?.headers).get("Authorization"),
        error: fetched.error,
        rows: fetched.rows,
      });
    });

    it("prefers the native settings over the legacy options in one file", async () => {
      world.writeConfigFile(
        "opencode.json",
        JSON.stringify({
          provider: {
            gproxy: {
              options: { baseURL: "https://legacy.example/codex/v1", apiKey: "gk-legacy" },
            },
          },
          providers: {
            gproxy: {
              settings: { baseURL: "https://native.example/codex/v1", apiKey: "gk-native" },
            },
          },
        }),
      );
      const http = fakeHttp(() => [credential("work", [cycle("codex_7d", "24")], "Work")]);

      const fetched = await fetchEnrolled();

      const [url, init] = http.mock.calls[0] ?? [];
      z.object({
        calls: z.literal(1),
        url: z.literal("https://native.example/admin/api/credentials/usage?enabled=true"),
        authorization: z.literal("Bearer gk-native"),
        error: z.undefined().optional(),
      }).parse({
        calls: http.mock.calls.length,
        url,
        authorization: new Headers(init?.headers).get("Authorization"),
        error: fetched.error,
      });
    });

    it("drops the legacy entry OpenCode's schema rejects", async () => {
      // A legacy `options.apiKey` that is not a string is a type the legacy schema rejects, so
      // the whole entry drops: no baseURL remains and GProxy stays unavailable without a request.
      writeLegacyConfig({ baseURL: "https://legacy.example/codex/v1", apiKey: null });
      const http = fakeHttp(() => []);

      const fetched = await fetchEnrolled();

      z.object({
        error: z.object({ code: z.literal("not_configured") }),
        rows: z.tuple([]),
        calls: z.literal(0),
      }).parse({
        error: fetched.error,
        rows: fetched.rows,
        calls: http.mock.calls.length,
      });
    });
  });

  describe("quotaMode layouts", () => {
    const twoAccounts = () => [
      credential("work", [cycle("codex_7d", "24")], "Work"),
      credential("team", [cycle("codex_7d", "100")], "Team"),
    ];

    it.each([
      { name: "omitted", settings: {} },
      { name: "empty", settings: { quotaMode: "" } },
      { name: "whitespace-only", settings: { quotaMode: " \t " } },
    ])("shows the provider summary for a $name quotaMode", async ({ settings }) => {
      writeNativeConfig({
        baseURL: "https://gproxy.example/codex/v1",
        apiKey: "gk-test",
        ...settings,
      });
      fakeHttp(twoAccounts);

      const fetched = await fetchEnrolled();

      z.tuple([
        z.object({
          id: z.literal("gproxy.window.codex_7d"),
          account: z.literal("GProxy"),
          label: z.literal("codex_7d"),
          type: z.literal("quota"),
          percentRemaining: z.literal(38),
          text: z.null(),
          resetsAt: z.null(),
        }),
      ]).parse(observedRows(fetched.rows));
    });

    it("shows the same summary for an explicit provider quotaMode", async () => {
      conn({ quotaMode: "provider" });
      fakeHttp(twoAccounts);

      const fetched = await fetchEnrolled();

      z.tuple([
        z.object({
          id: z.literal("gproxy.window.codex_7d"),
          account: z.literal("GProxy"),
          label: z.literal("codex_7d"),
          type: z.literal("quota"),
          percentRemaining: z.literal(38),
          text: z.null(),
          resetsAt: z.null(),
        }),
      ]).parse(observedRows(fetched.rows));
    });

    it("shows one account per credential when quotaMode is accounts", async () => {
      conn({ quotaMode: "accounts" });
      fakeHttp(twoAccounts);

      const fetched = await fetchEnrolled();

      z.tuple([
        z.object({
          id: z.literal("gproxy.window.codex_7d"),
          account: z.literal("Work"),
          label: z.literal("codex_7d"),
          type: z.literal("quota"),
          percentRemaining: z.literal(76),
          text: z.null(),
          resetsAt: z.null(),
        }),
        z.object({
          id: z.literal("gproxy.window.codex_7d"),
          account: z.literal("Team"),
          label: z.literal("codex_7d"),
          type: z.literal("quota"),
          percentRemaining: z.literal(0),
          text: z.null(),
          resetsAt: z.null(),
        }),
      ]).parse(observedRows(fetched.rows));
    });

    it.each(["acounts", "Accounts", " Provider ", "provider accounts", "PROVIDER"])(
      "asks nothing for quotaMode %j",
      async (quotaMode) => {
        conn({ quotaMode });
        const http = fakeHttp(() => []);

        const fetched = await fetchEnrolled();

        z.object({
          available: z.literal(false),
          error: z.object({ code: z.literal("not_configured") }),
          rows: z.tuple([]),
          calls: z.literal(0),
        }).parse({
          available: await gproxyProvider.isAvailable({
            locationDirectory: NO_PROJECT_DIRECTORY,
            config: { requestTimeoutMs: 5_000, enabledProviders: ["gproxy"] },
          } as never),
          error: fetched.error,
          rows: fetched.rows,
          calls: http.mock.calls.length,
        });
      },
    );

    it.each([
      { kind: "a number", quotaMode: 7 },
      { kind: "a boolean", quotaMode: true },
      { kind: "an object", quotaMode: {} },
      { kind: "an array", quotaMode: [] },
      { kind: "null", quotaMode: null },
    ])(
      "reads a non-string quotaMode (%s) as omitted and shows the summary",
      async ({ quotaMode }) => {
        // Only strings reach the layout check; any other value folds into "omitted", so the
        // provider summary stays the default instead of rejecting the whole configuration.
        writeRawSettings({
          baseURL: "https://gproxy.example/codex/v1",
          apiKey: "gk-test",
          quotaMode,
        });
        fakeHttp(() => [credential("work", [cycle("codex_7d", "24")], "Work")]);

        const fetched = await fetchEnrolled();

        z.object({
          error: z.undefined().optional(),
          rows: z.tuple([
            z.object({
              id: z.literal("gproxy.window.codex_7d"),
              account: z.literal("GProxy"),
              percentRemaining: z.literal(76),
              text: z.null(),
            }),
          ]),
        }).parse({ error: fetched.error, rows: observedRows(fetched.rows) });
      },
    );
  });

  describe("API key sources", () => {
    const oneAccount = () => [credential("work", [cycle("codex_7d", "24")], "Work")];

    it("sends the configured key as a literal Bearer", async () => {
      conn();
      const http = fakeHttp(oneAccount);

      const fetched = await fetchEnrolled();

      const [url, init] = http.mock.calls[0] ?? [];
      z.object({
        calls: z.literal(1),
        url: z.literal("https://gproxy.example/admin/api/credentials/usage?enabled=true"),
        authorization: z.literal("Bearer gk-test"),
        error: z.undefined().optional(),
      }).parse({
        calls: http.mock.calls.length,
        url,
        authorization: new Headers(init?.headers).get("Authorization"),
        error: fetched.error,
      });
    });

    it("sends a padded literal key trimmed as the Bearer", async () => {
      writeNativeConfig({ baseURL: "https://gproxy.example/codex/v1", apiKey: "  gk-office  " });
      const http = fakeHttp(oneAccount);

      await fetchEnrolled();

      const [, init] = http.mock.calls[0] ?? [];
      z.object({
        calls: z.literal(1),
        authorization: z.literal("Bearer gk-office"),
      }).parse({
        calls: http.mock.calls.length,
        authorization: new Headers(init?.headers).get("Authorization"),
      });
    });

    it.each([
      { shape: "omitted", apiKey: undefined },
      { shape: "null", apiKey: null },
      { shape: "empty", apiKey: "" },
      { shape: "whitespace-only", apiKey: " \t " },
    ])("loads without Authorization for an $shape apiKey", async ({ apiKey }) => {
      writeNativeConfig({ baseURL: "https://gproxy.example/codex/v1", apiKey });
      const http = fakeHttp(oneAccount);

      const fetched = await fetchEnrolled();

      const [, init] = http.mock.calls[0] ?? [];
      z.object({
        calls: z.literal(1),
        authorization: z.null(),
        error: z.undefined().optional(),
      }).parse({
        calls: http.mock.calls.length,
        authorization: new Headers(init?.headers).get("Authorization"),
        error: fetched.error,
      });
    });

    it("prefers GPROXY_API_KEY over the configured key", async () => {
      conn();
      process.env.GPROXY_API_KEY = "gk-env";
      const http = fakeHttp(oneAccount);

      await fetchEnrolled();

      const [, init] = http.mock.calls[0] ?? [];
      z.object({
        calls: z.literal(1),
        authorization: z.literal("Bearer gk-env"),
      }).parse({
        calls: http.mock.calls.length,
        authorization: new Headers(init?.headers).get("Authorization"),
      });
    });

    it("uses GPROXY_API_KEY when the settings carry no key", async () => {
      writeNativeConfig({ baseURL: "https://gproxy.example/codex/v1" });
      process.env.GPROXY_API_KEY = "gk-env";
      const http = fakeHttp(oneAccount);

      const fetched = await fetchEnrolled();

      const [, init] = http.mock.calls[0] ?? [];
      z.object({
        calls: z.literal(1),
        authorization: z.literal("Bearer gk-env"),
        error: z.undefined().optional(),
      }).parse({
        calls: http.mock.calls.length,
        authorization: new Headers(init?.headers).get("Authorization"),
        error: fetched.error,
      });
    });

    it("resolves a {env:GPROXY_API_KEY} template through the common pipeline", async () => {
      writeNativeConfig({
        baseURL: "https://gproxy.example/codex/v1",
        apiKey: "{env:GPROXY_API_KEY}",
      });
      process.env.GPROXY_API_KEY = "gk-from-env";
      const http = fakeHttp(oneAccount);

      const fetched = await fetchEnrolled();

      const [, init] = http.mock.calls[0] ?? [];
      z.object({
        calls: z.literal(1),
        authorization: z.literal("Bearer gk-from-env"),
        error: z.undefined().optional(),
      }).parse({
        calls: http.mock.calls.length,
        authorization: new Headers(init?.headers).get("Authorization"),
        error: fetched.error,
      });
    });

    it("leaves a template naming another variable unresolved, without a key", async () => {
      // The vendor may only fill in GPROXY_API_KEY, so the template resolves to none and the
      // request goes out keyless — the other variable's value never rides along.
      writeNativeConfig({
        baseURL: "https://gproxy.example/codex/v1",
        apiKey: "{env:NOT_ALLOWED}",
      });
      process.env.NOT_ALLOWED = "gk-not-allowed";
      const http = fakeHttp(oneAccount);

      await fetchEnrolled();

      const [, init] = http.mock.calls[0] ?? [];
      z.object({
        calls: z.literal(1),
        authorization: z.null(),
      }).parse({
        calls: http.mock.calls.length,
        authorization: new Headers(init?.headers).get("Authorization"),
      });
    });

    it("falls back to the stored API-key login", async () => {
      writeNativeConfig({ baseURL: "https://gproxy.example/codex/v1" });
      world.storeLogins([keyLogin("gproxy-stored", "gproxy", "gk-stored")]);
      const http = fakeHttp(oneAccount);

      const fetched = await fetchEnrolled();

      const [, init] = http.mock.calls[0] ?? [];
      z.object({
        calls: z.literal(1),
        authorization: z.literal("Bearer gk-stored"),
        error: z.undefined().optional(),
      }).parse({
        calls: http.mock.calls.length,
        authorization: new Headers(init?.headers).get("Authorization"),
        error: fetched.error,
      });
    });

    it("prefers the environment key over the stored login", async () => {
      writeNativeConfig({ baseURL: "https://gproxy.example/codex/v1" });
      world.storeLogins([keyLogin("gproxy-stored", "gproxy", "gk-stored")]);
      process.env.GPROXY_API_KEY = "gk-env";
      const http = fakeHttp(oneAccount);

      await fetchEnrolled();

      const [, init] = http.mock.calls[0] ?? [];
      z.object({
        calls: z.literal(1),
        authorization: z.literal("Bearer gk-env"),
      }).parse({
        calls: http.mock.calls.length,
        authorization: new Headers(init?.headers).get("Authorization"),
      });
    });

    it("ignores a stored OAuth login, which is not a key", async () => {
      // The vendor reads key logins only, so an OAuth sign-in of the same integration never
      // completes the request and the gateway stays keyless.
      writeNativeConfig({ baseURL: "https://gproxy.example/codex/v1" });
      world.storeLogins([
        keyLogin("gproxy-oauth", "gproxy", "", { value: { type: "oauth", access: "tok" } }),
      ]);
      const http = fakeHttp(oneAccount);

      await fetchEnrolled();

      const [, init] = http.mock.calls[0] ?? [];
      z.object({
        calls: z.literal(1),
        authorization: z.null(),
      }).parse({
        calls: http.mock.calls.length,
        authorization: new Headers(init?.headers).get("Authorization"),
      });
    });
  });

  describe("config precedence", () => {
    it("lets an OPENCODE_CONFIG file win over the global one", async () => {
      writeNativeConfig({ baseURL: "https://trusted.example", apiKey: "gk-trusted" });
      const overlay = writeConfigAtPath(
        "opencode-overlay.json",
        JSON.stringify({
          providers: {
            gproxy: { settings: { baseURL: "https://overlay.example", apiKey: "gk-overlay" } },
          },
        }),
      );
      process.env.OPENCODE_CONFIG = overlay;
      const http = fakeHttp(() => [credential("work", [cycle("codex_7d", "24")], "Work")]);

      const fetched = await fetchEnrolled();

      // The overlay is the config OpenCode ends up with, so the request carries its origin and
      // key, not the global file's.
      const [url, init] = http.mock.calls[0] ?? [];
      z.object({
        calls: z.literal(1),
        url: z.literal("https://overlay.example/admin/api/credentials/usage?enabled=true"),
        authorization: z.literal("Bearer gk-overlay"),
        error: z.undefined().optional(),
      }).parse({
        calls: http.mock.calls.length,
        url,
        authorization: new Headers(init?.headers).get("Authorization"),
        error: fetched.error,
      });
    });

    it("lets a project config win over the global one", async () => {
      writeNativeConfig({ baseURL: "https://trusted.example", apiKey: "gk-trusted" });
      const projectDirectory = join(world.root, "project");
      writeConfigAtPath(
        "project/opencode.json",
        JSON.stringify({
          providers: {
            gproxy: { settings: { baseURL: "https://project.example", apiKey: "gk-project" } },
          },
        }),
      );
      const http = fakeHttp(() => [credential("work", [cycle("codex_7d", "24")], "Work")]);

      const fetched = await fetchAt(projectDirectory);

      const [url, init] = http.mock.calls[0] ?? [];
      z.object({
        calls: z.literal(1),
        url: z.literal("https://project.example/admin/api/credentials/usage?enabled=true"),
        authorization: z.literal("Bearer gk-project"),
        error: z.undefined().optional(),
      }).parse({
        calls: http.mock.calls.length,
        url,
        authorization: new Headers(init?.headers).get("Authorization"),
        error: fetched.error,
      });
    });

    it("lets a project config win over an OPENCODE_CONFIG file", async () => {
      const overlay = writeConfigAtPath(
        "opencode-overlay.json",
        JSON.stringify({
          providers: {
            gproxy: { settings: { baseURL: "https://overlay.example", apiKey: "gk-overlay" } },
          },
        }),
      );
      process.env.OPENCODE_CONFIG = overlay;
      const projectDirectory = join(world.root, "project");
      writeConfigAtPath(
        "project/opencode.json",
        JSON.stringify({
          providers: {
            gproxy: { settings: { baseURL: "https://project.example", apiKey: "gk-project" } },
          },
        }),
      );
      const http = fakeHttp(() => [credential("work", [cycle("codex_7d", "24")], "Work")]);

      await fetchAt(projectDirectory);

      z.object({
        calls: z.literal(1),
        url: z.literal("https://project.example/admin/api/credentials/usage?enabled=true"),
      }).parse({
        calls: http.mock.calls.length,
        url: http.mock.calls[0]?.[0],
      });
    });

    it("observes a changed config on the next operation", async () => {
      conn();
      const http = fakeHttp(() => [credential("work", [cycle("codex_7d", "24")], "Work")]);

      const first = await fetchEnrolled();
      writeNativeConfig({ baseURL: "https://second.example/codex/v1", apiKey: "gk-test" });
      const second = await fetchEnrolled();

      // Every operation reads the files again: the second fetch asks the new origin.
      z.object({
        calls: z.tuple([
          z.literal("https://gproxy.example/admin/api/credentials/usage?enabled=true"),
          z.literal("https://second.example/admin/api/credentials/usage?enabled=true"),
        ]),
        errors: z.tuple([z.undefined(), z.undefined()]),
        firstRows: z.literal(1),
        secondRows: z.literal(1),
      }).parse({
        calls: http.mock.calls.map(([url]) => url),
        errors: [first.error, second.error],
        firstRows: first.rows.length,
        secondRows: second.rows.length,
      });
    });
  });

  it("matches gproxy models only, not other providers or old role ids", () => {
    expect(gproxyProvider.matchesCurrentModel?.("gproxy/codex")).toBe(true);
    expect(gproxyProvider.matchesCurrentModel?.("GPROXY/codex")).toBe(true);
    expect(gproxyProvider.matchesCurrentModel?.("office/codex")).toBe(false);
    expect(gproxyProvider.matchesCurrentModel?.("gproxy-work/codex")).toBe(false);
  });

  describe("provider summary", () => {
    it.each([
      {
        name: "includes a real zero in the window average",
        accounts: [
          credential("work", [cycle("codex_7d", "24")], "Work"),
          credential("team", [cycle("codex_7d", "100")], "Team"),
        ],
        expected: [expectedRow("GProxy", 38)],
      },
      {
        name: "keeps a strict zero when every sample is fully used",
        accounts: [
          credential("work", [cycle("codex_7d", "100")], "Work"),
          credential("team", [cycle("codex_7d", "100")], "Team"),
        ],
        expected: [expectedRow("GProxy", 0)],
      },
      {
        name: "shows a window that only had missing samples instead of hiding it",
        accounts: [
          credential("work", [cycle("codex_7d", null)], "Work"),
          credential("team", [cycle("codex_7d", null)], "Team"),
        ],
        expected: [expectedRow("GProxy", "2 without a sample")],
      },
      {
        name: "keeps a measured window beside a without-sample window",
        accounts: [
          credential("work", [cycle("codex_7d", "24"), cycle("week", null)], "Work"),
          credential("team", [cycle("codex_7d", "100")], "Team"),
        ],
        expected: [
          expectedRow("GProxy", 38),
          expectedRow("GProxy", "1 without a sample", { id: "gproxy.window.week", label: "week" }),
        ],
      },
      {
        name: "averages measured cycles and leaves missing cycles out",
        accounts: [
          credential("work", [cycle("codex_7d", "24")], "Work"),
          credential("team", [cycle("codex_7d", null)], "Team"),
        ],
        expected: [expectedRow("GProxy", 76)],
      },
      {
        name: "averages fractional provider means before rounding",
        accounts: [
          credential("work", [cycle("codex_7d", "24.6")], "Work"),
          credential("team", [cycle("codex_7d", "24.7")], "Team"),
        ],
        expected: [expectedRow("GProxy", 75)],
      },
      {
        name: "rounds a near-full provider mean to zero",
        accounts: [
          credential("work", [cycle("codex_7d", "99.8")], "Work"),
          credential("team", [cycle("codex_7d", "100")], "Team"),
        ],
        expected: [expectedRow("GProxy", 0)],
      },
    ])("provider summary: $name", async ({ accounts, expected }) => {
      conn();
      fakeHttp(() => accounts);

      const fetched = await fetchEnrolled();

      expect(fetched.error).toBeUndefined();
      expect(rowSummary(fetched.rows)).toEqual(expected);
    });

    it("gives measured rows a percent without text and without-sample rows text without a percent", async () => {
      conn();
      fakeHttp(() => [
        credential("work", [cycle("codex_7d", "24")], "Work"),
        credential("team", [cycle("week", null)], "Team"),
      ]);

      const fetched = await fetchEnrolled();

      // The measured row carries the numeric mean and no text at all; the without-sample row
      // carries only its text and no percent, so the view pipeline can tell the two apart.
      z.object({
        error: z.undefined().optional(),
        rows: z.tuple([
          z.object({
            id: z.literal("gproxy.window.codex_7d"),
            account: z.literal("GProxy"),
            percentRemaining: z.literal(76),
            text: z.undefined().optional(),
          }),
          z.object({
            id: z.literal("gproxy.window.week"),
            account: z.literal("GProxy"),
            percentRemaining: z.undefined().optional(),
            text: z.literal("1 without a sample"),
          }),
        ]),
      }).parse(fetched);
    });

    it("keeps numeric window ids in reply order and averages valid samples past malformed ones", async () => {
      conn();
      fakeHttp(() => [
        credential("work", [cycle("10", "24"), cycle("2", null)]),
        credential("team", [cycle("10", "invalid"), cycle("2", "100")]),
      ]);

      // Window 10 averages only the valid 76 past a malformed sample; window 2 keeps the strict
      // zero of its one valid sample beside a missing one. Measured rows carry no text.
      z.object({
        error: z.undefined().optional(),
        rows: z.tuple([
          z.object({
            id: z.literal("gproxy.window.10"),
            account: z.literal("GProxy"),
            percentRemaining: z.literal(76),
            text: z.undefined().optional(),
          }),
          z.object({
            id: z.literal("gproxy.window.2"),
            account: z.literal("GProxy"),
            percentRemaining: z.literal(0),
            text: z.undefined().optional(),
          }),
        ]),
      }).parse(await fetchEnrolled());
    });

    it("keeps each window key stable regardless of the order seen", async () => {
      conn();
      fakeHttp(() => [
        credential("work", [cycle("day_8h", "50"), cycle("codex_7d", "24")], "Work"),
      ]);
      const first = await fetchEnrolled();

      fakeHttp(() => [
        credential("work", [cycle("codex_7d", "24"), cycle("day_8h", "50")], "Work"),
      ]);
      const second = await fetchEnrolled();

      const keys = (fetched: { rows: QuotaRow[] }) => fetched.rows.map((row) => row.id).sort();
      expect(keys(first)).toEqual(["gproxy.window.codex_7d", "gproxy.window.day_8h"]);
      expect(keys(second)).toEqual(["gproxy.window.codex_7d", "gproxy.window.day_8h"]);
    });

    it("hashes a non-ASCII windowId to a stable reserved key", async () => {
      conn({ quotaMode: "accounts" });
      fakeHttp(() => [credential("work", [cycle("café ☕ shift", "24")], "Work")]);
      const first = await fetchEnrolled();
      const firstId = first.rows[0].id;
      expect(firstId.startsWith("gproxy.window.h")).toBe(true);

      fakeHttp(() => [credential("work", [cycle("café ☕ shift", "50")], "Work")]);
      const second = await fetchEnrolled();
      expect(second.rows[0].id).toBe(firstId);
    });

    it("hashes an ASCII windowId that only looks like a hashed key", async () => {
      conn({ quotaMode: "accounts" });
      // Within the length limit and plain ASCII, but it carries the reserved hash prefix, so the key
      // hashes it and the raw id never rides along as a segment.
      const reserved = `h${"a".repeat(43)}`;
      fakeHttp(() => [credential("work", [cycle(reserved, "24")], "Work")]);

      const fetched = await fetchEnrolled();

      z.string()
        .regex(/^gproxy\.window\.h[A-Za-z0-9_-]{43}$/u)
        .refine((id) => id !== `gproxy.window.${reserved}`)
        .parse(fetched.rows[0]?.id);
    });

    it("rejects a duplicate open window id in one account", async () => {
      conn();
      fakeHttp(() => [
        credential("work", [cycle("codex_7d", "24"), cycle("codex_7d", "50")], "Work"),
      ]);

      const fetched = await fetchEnrolled();

      expect(fetched.error).toMatchObject({ code: "bad_response" });
      expect(fetched.rows).toEqual([]);
    });

    it("allows a closed cycle to reuse an open window's id in one account", async () => {
      conn({ quotaMode: "accounts" });
      // The closed cycle's windowId is not part of the open-window uniqueness check.
      fakeHttp(() => [
        credential(
          "work",
          [cycle("codex_7d", "24"), cycle("codex_7d", "50", null, 1_767_236_400_000)],
          "Work",
        ),
      ]);

      const fetched = await fetchEnrolled();

      z.object({
        error: z.undefined().optional(),
        rows: z.tuple([
          z.object({
            account: z.literal("Work"),
            label: z.literal("codex_7d"),
            percentRemaining: z.literal(76),
          }),
        ]),
      }).parse(fetched);
    });

    it("rejects the whole reply when a closed cycle's sample usedPercent is a number", async () => {
      conn({ quotaMode: "accounts" });
      // Raw fixture: the closed cycle's numeric usedPercent is shape-checked like any other.
      fakeHttp(() => [
        {
          credential: { id: "work", label: "Work" },
          cycles: [
            {
              windowId: "closed_win",
              closedAtMs: 1_767_236_400_000,
              endsAtMs: null,
              sample: { usedPercent: 24 },
            },
            {
              windowId: "codex_7d",
              closedAtMs: null,
              endsAtMs: null,
              sample: { usedPercent: "30" },
            },
          ],
        },
      ]);

      const fetched = await fetchEnrolled();

      z.object({
        error: z.object({
          code: z.literal("bad_response"),
        }),
        rows: z.tuple([]),
      }).parse(fetched);
    });

    it("clears without an error when every cycle is closed", async () => {
      conn();
      fakeHttp(() => [
        credential("work", [cycle("codex_7d", "24", null, 1_767_236_400_000)], "Work"),
      ]);

      const fetched = await fetchEnrolled();

      expect(fetched.empty).toBe(true);
      expect(fetched.rows).toEqual([]);
    });
  });

  describe("accounts rows", () => {
    it.each([
      {
        name: "splits each account with its own row, 76 then 0 for the same window",
        accounts: [
          credential("work", [cycle("codex_7d", "24")], "Work"),
          credential("team", [cycle("codex_7d", "100")], "Team"),
        ],
        expected: [expectedRow("Work", 76), expectedRow("Team", 0)],
      },
      {
        name: "names an account by its credential label",
        accounts: [credential("unknown-cred", [cycle("codex_7d", "24")], "Unknown")],
        expected: [expectedRow("Unknown", 76)],
      },
      {
        name: "reads a missing sample as a text row",
        accounts: [credential("work", [cycle("codex_7d", null)], "Work")],
        expected: [expectedRow("Work", "No sample")],
      },
      {
        name: "reads a broken sample as a malformed text row",
        accounts: [credential("work", [cycle("codex_7d", "abc")], "Work")],
        expected: [expectedRow("Work", "malformed")],
      },
    ])("accounts rows: $name", async ({ accounts, expected }) => {
      conn({ quotaMode: "accounts" });
      fakeHttp(() => accounts);

      const fetched = await fetchEnrolled();

      expect(fetched.error).toBeUndefined();
      expect(rowSummary(fetched.rows)).toEqual(expected);
    });

    it.each([
      { name: "a null credential label", label: null },
      { name: "an empty credential label", label: "" },
      { name: "a whitespace-only credential label", label: " \t " },
    ])("falls back to Account for $name", async ({ label }) => {
      conn({ quotaMode: "accounts" });
      fakeHttp(() => [credential("work", [cycle("codex_7d", "24")], label)]);

      const fetched = await fetchEnrolled();

      expect(fetched.error).toBeUndefined();
      expect(rowSummary(fetched.rows)).toEqual([expectedRow("Account", 76)]);
    });

    it("truncates a long credential label to the validator limit", async () => {
      conn({ quotaMode: "accounts" });
      fakeHttp(() => [credential("work", [cycle("codex_7d", "24")], "𐀀".repeat(100))]);

      const fetched = await fetchEnrolled();

      expect(fetched.error).toBeUndefined();
      expect(fetched.rows).toHaveLength(1);
      expect(Array.from(fetched.rows[0].account ?? "").length).toBe(80);
    });

    it("truncates a long Unicode window label to the limit without dropping the row", async () => {
      conn({ quotaMode: "accounts" });
      const longId = "𐀀".repeat(100); // 100 code points, all outside the BMP

      fakeHttp(() => [credential("work", [cycle(longId, "24")], "Work")]);

      const fetched = await fetchEnrolled();

      expect(fetched.error).toBeUndefined();
      expect(fetched.rows).toHaveLength(1);
      expect(Array.from(fetched.rows[0].label).length).toBe(80);
    });

    it("keeps a combining-mark window id and bounds its label to 80 code points", async () => {
      conn({ quotaMode: "accounts" });
      // 160 code points of "e" + combining acute: sanitizing keeps every point, and the label
      // truncation counts code points, so it keeps exactly 40 whole characters.
      fakeHttp(() => [credential("work", [cycle("e\u0301".repeat(80), "24")], "Work")]);

      const fetched = await fetchEnrolled();

      z.object({
        error: z.undefined().optional(),
        rows: z.tuple([
          z.object({
            label: z.literal("e\u0301".repeat(40)),
            resetsAt: z.undefined().optional(),
          }),
        ]),
      }).parse(fetched);
    });

    it("allows identical labels for different credential ids", async () => {
      conn({ quotaMode: "accounts" });
      fakeHttp(() => [
        credential("work", [cycle("codex_7d", "24")], "Same"),
        credential("team", [cycle("other", "30")], "Same"),
      ]);

      const fetched = await fetchEnrolled();

      expect(fetched.error).toBeUndefined();
      expect(rowSummary(fetched.rows)).toEqual([
        expectedRow("Same", 76),
        expectedRow("Same", 70, { id: "gproxy.window.other", label: "other" }),
      ]);
    });

    it("keeps two ids that differ only by surrounding whitespace as distinct accounts", async () => {
      conn({ quotaMode: "accounts" });
      // Uniqueness compares the raw ids, so " work " is not "work" and neither is trimmed away.
      fakeHttp(() => [
        credential("work", [cycle("codex_7d", "24")], "Work"),
        credential(" work ", [cycle("other", "30")], "Other"),
      ]);

      const fetched = await fetchEnrolled();

      z.object({
        error: z.undefined().optional(),
        rows: z.tuple([
          z.object({
            account: z.literal("Work"),
            percentRemaining: z.literal(76),
          }),
          z.object({
            account: z.literal("Other"),
            percentRemaining: z.literal(70),
          }),
        ]),
      }).parse(fetched);
    });

    describe("credential id validation", () => {
      it.each([
        {
          name: "an empty credential id",
          reply: () => [credential("", [cycle("codex_7d", "24")], "Work")],
        },
        {
          name: "a whitespace-only credential id",
          reply: () => [credential("   ", [cycle("codex_7d", "24")], "Work")],
        },
        {
          name: "a duplicate credential id in one reply",
          reply: () => [
            credential("work", [cycle("codex_7d", "24")], "Work"),
            credential("work", [cycle("other", "30")], "Other"),
          ],
        },
      ])("rejects $name as bad_response", async ({ reply }) => {
        conn({ quotaMode: "accounts" });
        fakeHttp(reply);

        const fetched = await fetchEnrolled();

        expect(fetched.error).toMatchObject({ code: "bad_response" });
        expect(fetched.rows).toEqual([]);
      });
    });
  });

  describe("fractional remainder", () => {
    it.each([
      { used: "99.9", expected: 0 },
      { used: "100", expected: 0 },
      { used: "50.5", expected: 50 },
      { used: "24.5", expected: 76 },
    ])(
      "rounds the remainder of a $used used cycle to a whole percent",
      async ({ used, expected }) => {
        conn({ quotaMode: "accounts" });
        fakeHttp(() => [credential("work", [cycle("codex_7d", used)], "Work")]);

        const fetched = await fetchEnrolled();

        expect(fetched.rows).toHaveLength(1);
        expect(fetched.rows[0].percentRemaining).toBe(expected);
      },
    );

    it("trims and clamps the signed decimals, and marks exponent and overflow strings malformed", async () => {
      conn({ quotaMode: "accounts" });
      fakeHttp(() => [
        credential(
          "work",
          [
            cycle("lead", " +.5 "),
            cycle("neg", "-1"),
            cycle("over", "101"),
            cycle("exp", "1e2"),
            cycle("huge", "9".repeat(400)),
            cycle("none", null),
          ],
          "Work",
        ),
      ]);

      const fetched = await fetchEnrolled();

      // An independent schema reads the observed row fields: the trim and clamp happen after a
      // clean parse, while anything the decimal grammar rejects stays a malformed text row.
      z.object({
        error: z.undefined().optional(),
        rows: z.tuple([
          z.object({
            id: z.literal("gproxy.window.lead"),
            percentRemaining: z.literal(100),
            text: z.null(),
          }),
          z.object({
            id: z.literal("gproxy.window.neg"),
            percentRemaining: z.literal(100),
            text: z.null(),
          }),
          z.object({
            id: z.literal("gproxy.window.over"),
            percentRemaining: z.literal(0),
            text: z.null(),
          }),
          z.object({
            id: z.literal("gproxy.window.exp"),
            percentRemaining: z.null(),
            text: z.literal("malformed"),
          }),
          z.object({
            id: z.literal("gproxy.window.huge"),
            percentRemaining: z.null(),
            text: z.literal("malformed"),
          }),
          z.object({
            id: z.literal("gproxy.window.none"),
            percentRemaining: z.null(),
            text: z.literal("No sample"),
          }),
        ]),
      }).parse({
        error: fetched.error,
        rows: fetched.rows.map((row) => ({
          id: row.id,
          percentRemaining: row.percentRemaining ?? null,
          text: row.text ?? null,
        })),
      });
    });
  });

  describe("resets", () => {
    const resetWhen = Date.parse("2026-06-01T00:00:00.000Z");
    it.each([
      {
        name: "an integer in date range",
        endsAt: resetWhen,
        resetsAt: "2026-06-01T00:00:00.000Z",
      },
      { name: "the epoch", endsAt: 0, resetsAt: "1970-01-01T00:00:00.000Z" },
      { name: "a fractional ms", endsAt: resetWhen + 0.5, resetsAt: null },
      { name: "MAX_SAFE_INTEGER", endsAt: Number.MAX_SAFE_INTEGER, resetsAt: null },
    ])("keeps a reset time only for $name", async ({ endsAt, resetsAt }) => {
      conn({ quotaMode: "accounts" });
      fakeHttp(() => [credential("work", [cycle("codex_7d", "24", endsAt)], "Work")]);

      const fetched = await fetchEnrolled();

      expect(rowSummary(fetched.rows)).toEqual([expectedRow("Work", 76, { resetsAt })]);
    });

    it("keeps the row but drops the reset time for an out-of-range date", async () => {
      conn({ quotaMode: "accounts" });
      // A safe-integer ms whose date is valid but whose ISO year is outside 0000–9999.
      fakeHttp(() => [
        credential("work", [cycle("codex_7d", "24", 8_640_000_000_000_000)], "Work"),
      ]);

      const fetched = await fetchEnrolled();

      expect(fetched.error).toBeUndefined();
      expect(fetched.rows).toHaveLength(1);
      expect(fetched.rows[0].resetsAt).toBeUndefined();
    });
  });

  describe("response size", () => {
    /** A valid body padded with an ignored metadata field to about `kiB` kibibytes. */
    function paddedUsage(kib: number, windowId = "codex_7d"): unknown {
      return [
        {
          metadata: "m".repeat(kib * 1024),
          credential: { id: "work", label: "Work" },
          cycles: [cycle(windowId, "24")],
        },
      ];
    }

    it("accepts a valid reply over the old 256 KiB cap in both modes", async () => {
      conn();
      // Past the old 256 KiB cap, under the 2 MiB cap: the ignored metadata field is dropped.
      fakeHttp(() => paddedUsage(300));

      const provider = await fetchEnrolled();
      expect(provider.error).toBeUndefined();
      expect(rowSummary(provider.rows)).toEqual([expectedRow("GProxy", 76)]);

      conn({ quotaMode: "accounts" });
      const accounts = await fetchEnrolled();
      expect(accounts.error).toBeUndefined();
      expect(rowSummary(accounts.rows)).toEqual([expectedRow("Work", 76)]);
    });

    it("reports a reply over the 2 MiB cap as bad_response with no rows", async () => {
      conn();
      const http = fakeHttp(
        () => new Response(JSON.stringify({ metadata: "m".repeat(3 * 1024 * 1024) })),
      );

      const fetched = await fetchEnrolled();

      // The oversized body never reaches the schema: the transport refuses it as a plain
      // bad_response, without a size hint, and exactly one request was made.
      expect(fetched.error).toMatchObject({ code: "bad_response" });
      expect(fetched.rows).toEqual([]);
      expect(http).toHaveBeenCalledTimes(1);
    });

    it.each([
      {
        name: "an over-cap JSON reply",
        reply: () => new Response(JSON.stringify({ metadata: "m".repeat(3 * 1024 * 1024) })),
      },
      {
        name: "an under-cap reply of the wrong shape",
        reply: () => new Response(JSON.stringify({ not: "a credential" })),
      },
      {
        name: "a non-JSON reply",
        reply: () => new Response("<html>"),
      },
    ])("reports $name as bad_response", async ({ reply }) => {
      conn();
      const http = fakeHttp(reply);

      const fetched = await fetchEnrolled();

      expect(fetched.error).toMatchObject({ code: "bad_response" });
      expect(fetched.rows).toEqual([]);
      expect(http).toHaveBeenCalledTimes(1);
    });
  });

  describe("errors", () => {
    it("reports a refused request as an error without rows", async () => {
      conn();
      const http = fakeHttp(() => new Response(JSON.stringify({ error: "no" }), { status: 401 }));

      const fetched = await fetchEnrolled();

      expect(fetched.error).toMatchObject({ code: "login_expired", status: 401 });
      expect(fetched.rows).toEqual([]);
      expect(http).toHaveBeenCalledTimes(1);
    });

    it("reports a 403 denial with its status and a fixed hint, no rows", async () => {
      conn();
      const http = fakeHttp(
        () => new Response(JSON.stringify({ error: "forbidden" }), { status: 403 }),
      );

      const fetched = await fetchEnrolled();

      expect(fetched.error).toMatchObject({ code: "provider_error", status: 403 });
      expect(fetched.error.detail).toContain(
        "GPROXY denied quota access. If the gateway requires authentication, check that the connection's apiKey has management permission and access to the required GPROXY scope.",
      );
      expect(fetched.error.detail).not.toContain("forbidden");
      expect(fetched.rows).toEqual([]);
      expect(http).toHaveBeenCalledTimes(1);
    });

    it("reports a 403 denial for a keyless gateway with its status and no rows", async () => {
      writeNativeConfig({ baseURL: "https://gproxy.example/codex/v1" });
      const http = fakeHttp(
        () => new Response(JSON.stringify({ error: "forbidden" }), { status: 403 }),
      );

      const fetched = await fetchEnrolled();

      z.object({
        error: z.object({ code: z.literal("provider_error"), status: z.literal(403) }),
        calls: z.literal(1),
        authorization: z.null(),
      }).parse({
        error: fetched.error,
        calls: http.mock.calls.length,
        authorization: new Headers(http.mock.calls[0]?.[1].headers).get("Authorization"),
      });
      expect(fetched.rows).toEqual([]);
    });

    it("reports another status as a provider error with its status", async () => {
      conn();
      const http = fakeHttp(
        () => new Response(JSON.stringify({ error: "unavailable" }), { status: 503 }),
      );

      const fetched = await fetchEnrolled();

      expect(fetched.error).toMatchObject({ code: "provider_error", status: 503 });
      expect(fetched.rows).toEqual([]);
      expect(http).toHaveBeenCalledTimes(1);
    });

    it("reports a connection failure as a network error without rows", async () => {
      conn();
      const http = fakeHttp(() => {
        throw new Error("connect ECONNREFUSED 127.0.0.1:9");
      });

      const fetched = await fetchEnrolled();

      z.object({
        error: z.object({ code: z.literal("network") }),
        rows: z.tuple([]),
        calls: z.literal(1),
      }).parse({
        error: fetched.error,
        rows: fetched.rows,
        calls: http.mock.calls.length,
      });
    });

    it("reports a canceled request as a timeout without rows", async () => {
      conn();
      const http = fakeHttp(() => {
        throw new AxiosError("canceled", AxiosError.ERR_CANCELED);
      });

      const fetched = await fetchEnrolled();

      z.object({
        error: z.object({ code: z.literal("timeout") }),
        rows: z.tuple([]),
        calls: z.literal(1),
      }).parse({
        error: fetched.error,
        rows: fetched.rows,
        calls: http.mock.calls.length,
      });
    });
  });
});

describe("gproxy store lifecycle", () => {
  it("keeps the last full gproxy snapshot across a failing refresh and clears it on empty", async () => {
    // The store over the real gproxyProvider through loadProviderSource, with the world's temp
    // config and fake HTTP. file:null keeps everything in memory; a fixed clock keeps polls manual.
    const store = createTestStore();

    try {
      // Accounts mode with two credentials sharing one display label: the store numbers the
      // accounts apart by their logins.
      const twoAccounts = () => [
        credential("work", [cycle("codex_7d", "99.9")], "Work"),
        credential("team", [cycle("codex_7d", "99.9")], "Work"),
      ];
      conn({ quotaMode: "accounts" });

      // Goal 1 — the last full snapshot: accounts-mode rows and a fractional remainder.
      const calls: Array<{ url: string; auth: string | null }> = [];
      fakeHttp((url, init) => {
        calls.push({ url, auth: new Headers(init.headers).get("Authorization") });
        return twoAccounts();
      });
      const first = await store.refresh({ reason: "manual" });
      expect(calls).toHaveLength(1);
      expect(calls[0]?.url).toBe("https://gproxy.example/admin/api/credentials/usage?enabled=true");
      expect(calls[0]?.auth).toBe("Bearer gk-test");
      const export1 = buildQuotaExportFromSnapshot(first);
      const entries1 =
        export1.providers.gproxy?.status === "ok" ? export1.providers.gproxy.entries : [];
      expect(entries1).toHaveLength(2);
      for (const entry of entries1) {
        expect(entry.renderType).toBe("percent");
        if (entry.renderType === "percent") expect(entry.percentRemaining).toBe(0);
      }
      expect(new Set(entries1.map((entry) => entry.account))).toEqual(new Set(["Work", "Work 2"]));

      // Goal 2a — the gateway answers 503: the refresh fails and keeps the rows.
      fakeHttp(() => new Response(JSON.stringify([{ error: "unavailable" }]), { status: 503 }));
      const failed = await store.refresh({ reason: "manual" });
      expect(failed.providers[0]?.error).toMatchObject({ status: 503 });
      const kept = failed.providers[0]?.rows ?? [];
      expect(kept).toHaveLength(2);
      for (const row of kept) expect(row.percentRemaining).toBe(0);
      expect(new Set(kept.map((row) => row.account))).toEqual(new Set(["Work", "Work 2"]));

      // Goal 2b — an empty reply: the rows are cleared and the standard export shows no old quotas.
      fakeHttp(() => []);
      const cleared = await store.refresh({ reason: "manual" });
      expect(cleared.providers[0]?.rows).toEqual([]);
      const export3 = buildQuotaExportFromSnapshot(cleared);
      expect(export3.providers.gproxy).toMatchObject({ status: "ok", entries: [] });
    } finally {
      await store.dispose();
    }
  });

  it("switches the layout and the endpoint from the config alone, one live store across refreshes", async () => {
    // One store over the real gproxyProvider, created once: rewriting the settings' quotaMode,
    // baseURL or apiKey and refreshing again changes what the store asks and shows, without a
    // new store, and every change reads as a new cache identity that never restores old rows.
    const store = createTestStore();

    try {
      const calls: Array<{ url: string; auth: string | null }> = [];
      fakeHttp((_url, init) => {
        calls.push({ url: _url, auth: new Headers(init.headers).get("Authorization") });
        return [credential("user", [cycle("codex_7d", "24")], "Work")];
      });

      // First refresh: the default provider layout shows one numeric summary row under "GProxy".
      conn();
      const first = buildQuotaExportFromSnapshot(await store.refresh({ reason: "manual" }));
      z.object({
        status: z.literal("ok"),
        entries: z.tuple([
          z.object({
            renderType: z.literal("percent"),
            percentRemaining: z.literal(76),
            account: z.literal("GProxy"),
          }),
        ]),
      }).parse(first.providers.gproxy);

      // Only the layout changes: the next refresh reads the new quotaMode and shows account rows.
      conn({ quotaMode: "accounts" });
      const second = buildQuotaExportFromSnapshot(await store.refresh({ reason: "manual" }));
      z.object({
        status: z.literal("ok"),
        entries: z.tuple([
          z.object({
            renderType: z.literal("percent"),
            percentRemaining: z.literal(76),
            account: z.literal("Work"),
          }),
        ]),
      }).parse(second.providers.gproxy);

      // The endpoint changes too: the store asks the new URL under a new identity.
      conn({ baseURL: "https://other.example/codex/v1", quotaMode: "accounts" });
      const third = await store.refresh({ reason: "manual" });
      z.object({
        providerId: z.literal("gproxy"),
        error: z.undefined().optional(),
        rows: z.tuple([
          z.object({
            account: z.literal("Work"),
            percentRemaining: z.literal(76),
          }),
        ]),
      }).parse(third.providers[0]);

      // And a new key is asked as its own identity.
      conn({
        baseURL: "https://other.example/codex/v1",
        apiKey: "gk-other",
        quotaMode: "accounts",
      });
      await store.refresh({ reason: "manual" });

      // Every refresh asked exactly once, in the configured order: the store read the file's new
      // settings each time instead of reusing a cached result.
      z.object({
        calls: z.tuple([
          z.object({
            url: z.literal("https://gproxy.example/admin/api/credentials/usage?enabled=true"),
            auth: z.literal("Bearer gk-test"),
          }),
          z.object({
            url: z.literal("https://gproxy.example/admin/api/credentials/usage?enabled=true"),
            auth: z.literal("Bearer gk-test"),
          }),
          z.object({
            url: z.literal("https://other.example/admin/api/credentials/usage?enabled=true"),
            auth: z.literal("Bearer gk-test"),
          }),
          z.object({
            url: z.literal("https://other.example/admin/api/credentials/usage?enabled=true"),
            auth: z.literal("Bearer gk-other"),
          }),
        ]),
      }).parse({ calls });
    } finally {
      await store.dispose();
    }
  });

  it.each([
    { restore: true, name: "A → B → A" },
    { restore: false, name: "A → B" },
  ])(
    "shares one config snapshot across an operation's reads and drops a stale answer, $name",
    async ({ restore }) => {
      // The real store over the real gproxyProvider: the config file changes to B right before the
      // first fetch, so availability, identity and the fetch must share one snapshot of A, while
      // the check after the fetch reads again and drops A's answer when B is still on disk.
      const configA: GproxySettings = {
        baseURL: "https://first.example/codex/v1",
        apiKey: "gk-first",
      };
      const configB: GproxySettings = {
        baseURL: "https://second.example/codex/v1",
        apiKey: "gk-second",
      };
      writeNativeConfig(configA);
      let firstFetch = true;
      const wrappedProvider: typeof gproxyProvider = {
        ...gproxyProvider,
        async fetch(ctx) {
          if (firstFetch) {
            firstFetch = false;
            writeNativeConfig(configB);
            try {
              return await gproxyProvider.fetch(ctx);
            } finally {
              if (restore) {
                writeNativeConfig(configA);
              }
            }
          } else {
            return gproxyProvider.fetch(ctx);
          }
        },
      };
      const store = createTestStore([wrappedProvider]);
      const calls: string[] = [];
      fakeHttp((_url, init) => {
        const auth = new Headers(init.headers).get("Authorization") ?? "";
        calls.push(auth);
        switch (auth) {
          case "Bearer gk-first":
            return [credential("cred", [cycle("codex_7d", "20")])];
          case "Bearer gk-second":
            return [credential("cred", [cycle("codex_7d", "60")])];
          default:
            throw new Error(`gproxy test: unexpected Authorization ${auth}`);
        }
      });
      const gproxyWith = (percent: number) =>
        z.object({
          providerId: z.literal("gproxy"),
          rows: z.tuple([
            z.object({
              id: z.literal("gproxy.window.codex_7d"),
              account: z.literal("GProxy"),
              percentRemaining: z.literal(percent),
              text: z.undefined().optional(),
            }),
          ]),
        });
      const gproxyEmpty = z.object({
        providerId: z.literal("gproxy"),
        rows: z.tuple([]),
      });

      try {
        const first = await store.refresh({ reason: "manual" });
        // One request only, with A's key: the fetch ran on the snapshot's config, not on B.
        z.object({
          calls: z.tuple([z.literal("Bearer gk-first")]),
        }).parse({
          calls,
        });
        const afterFetch = await store.snapshot({ refresh: false });
        if (restore) {
          // A was restored before the post-fetch check, so A's answer is stored under A: both
          // the refresh result and the read-only snapshot show only A.
          gproxyWith(80).parse(first.providers[0]);
          gproxyWith(80).parse(afterFetch.providers[0]);
        } else {
          // B is still on disk: the post-fetch check reads another identity and drops A's
          // answer, so both snapshots show gproxy with no rows at all.
          gproxyEmpty.parse(first.providers[0]);
          gproxyEmpty.parse(afterFetch.providers[0]);
          // The next manual refresh reads B and shows B only.
          const second = await store.refresh({ reason: "manual" });
          z.object({
            calls: z.tuple([z.literal("Bearer gk-first"), z.literal("Bearer gk-second")]),
          }).parse({
            calls,
          });
          gproxyWith(40).parse(second.providers[0]);
          // A is back on disk: the read-only snapshot still shows no rows, so A's answer from the
          // first operation was never stored under any identity.
          writeNativeConfig(configA);
          const readOnly = await store.snapshot({ refresh: false });
          gproxyEmpty.parse(readOnly.providers[0]);
        }
      } finally {
        await store.dispose();
      }
    },
  );
});

describe("gproxy logins", () => {
  it("keeps the provider summary's one-element login apart from account logins", async () => {
    conn();
    fakeHttp(() => [credential("work", [cycle("codex_7d", "24")], "Work")]);

    const summary = await fetchResult();
    expect(summary.accounts[0]?.login).toBe(JSON.stringify(["gproxy"]));
    expect(summary.accounts[0]?.name).toBe("GProxy");

    conn({ quotaMode: "accounts" });
    const accounts = await fetchResult();
    expect(accounts.accounts[0]?.login).toBe(JSON.stringify(["gproxy", "work"]));
    expect(accounts.accounts[0]?.login).not.toBe(summary.accounts[0]?.login);
  });

  it("keeps each credential's login stable across config changes", async () => {
    conn({ quotaMode: "accounts" });
    fakeHttp(() => [credential("work", [cycle("codex_7d", "24")], "Work")]);

    const first = await fetchResult();
    expect(first.accounts.map((account) => account.name)).toEqual(["Work"]);
    const logins = first.accounts.map((account) => account.login);

    writeNativeConfig({
      baseURL: "https://second.example/codex/v1",
      apiKey: "gk-test",
      quotaMode: "accounts",
    });
    const second = await fetchResult();

    // The display and the request follow the config; the login stays tied to the credential id.
    expect(second.accounts.map((account) => account.login)).toEqual(logins);
    expect(logins).toEqual([JSON.stringify(["gproxy", "work"])]);
  });
});
