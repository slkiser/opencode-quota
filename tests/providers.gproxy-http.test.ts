/**
 * GProxy over the real Axios Node HTTP adapter: a loopback server on 127.0.0.1 stands in for the
 * gateway, so the wire itself is what gets exercised — method, path, headers, the refused redirect,
 * the reply size cap and the request deadline. No axios, adapter or fetch mock, and nothing leaves
 * the machine.
 */

import { once } from "node:events";
import { createServer, type RequestListener } from "node:http";

import { describe, expect, it } from "vite-plus/test";
import { z } from "zod";

import { gproxyProvider } from "../src/providers/gproxy.js";
import { fetchRows, useProviderWorld } from "./helpers/provider-fetch.js";

const world = useProviderWorld();

/** The valid wire fixture: one account with one open 7-day window at 24% used. */
const usage = [
  {
    credential: {
      id: "work",
      label: "Work",
    },
    cycles: [
      {
        windowId: "codex_7d",
        closedAtMs: null,
        endsAtMs: null,
        sample: {
          usedPercent: "24",
        },
      },
    ],
  },
];

/** The row the fixture forms in accounts mode: Work, 76% left, the 7-day window. */
const usageRow = z.object({
  id: z.literal("gproxy.window.codex_7d"),
  account: z.literal("Work"),
  label: z.literal("codex_7d"),
  percentRemaining: z.literal(76),
});

/** One request as the loopback server saw it: method, path and the two headers under test. */
type ObservedRequest = {
  method: string;
  url: string;
  authorization: string | null;
  accept: string | null;
};

/**
 * Writes the native `providers.gproxy.settings` of the global `opencode.json` with the gateway
 * URL, the key (`null` drops it) and the accounts layout the expected rows need.
 */
function writeConfig(baseURL: string, apiKey: string | null = "gk-wire"): void {
  world.writeConfigFile(
    "opencode.json",
    JSON.stringify({
      providers: {
        gproxy: {
          settings: {
            baseURL,
            ...(apiKey === null ? {} : { apiKey }),
            quotaMode: "accounts",
          },
        },
      },
    }),
  );
}

/** The provider's fetch as the store gets it, always enrolling the provider. */
function fetchEnrolled(config: Record<string, unknown> = {}) {
  return fetchRows(gproxyProvider, { enabledProviders: ["gproxy"], ...config });
}

/**
 * Runs `test` against a loopback server on an ephemeral port and always closes it: the server
 * listens on 127.0.0.1, `test` works against its baseURL, and afterwards the server closes and any
 * connection left open is dropped, so no socket outlives the test.
 */
async function withLoopbackServer(
  handler: RequestListener,
  test: (baseURL: string) => Promise<void>,
): Promise<void> {
  const server = createServer(handler);
  const listening = once(server, "listening");
  server.listen(0, "127.0.0.1");
  await listening;
  try {
    const address = server.address();
    if (!address || typeof address === "string") {
      throw new Error("the loopback server did not report a TCP address");
    }
    await test(`http://127.0.0.1:${address.port}`);
  } finally {
    const closed = once(server, "close");
    server.close();
    server.closeAllConnections();
    await closed;
  }
}

describe("gproxy over the real HTTP adapter", () => {
  it("sends the wire request with its key, then without one, and refuses a userinfo URL before any request", async () => {
    const observed: ObservedRequest[] = [];
    await withLoopbackServer(
      (request, response) => {
        observed.push({
          method: request.method ?? "",
          url: request.url ?? "",
          authorization: request.headers.authorization ?? null,
          accept: request.headers.accept ?? null,
        });
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify(usage));
      },
      async (baseURL) => {
        writeConfig(`${baseURL}/v1?stale=1`);
        const withKey = await fetchEnrolled();
        writeConfig(`${baseURL}/v1?stale=1`, null);
        const withoutKey = await fetchEnrolled();
        writeConfig(`http://user:pass@${new URL(baseURL).host}/v1?stale=1`);
        const userinfo = await fetchEnrolled();

        // The two accepted requests carry the fixed usage path and the client's Accept header; the
        // first carries the trimmed key as a literal Bearer, the second none. The userinfo URL is
        // refused by the request interceptor before the adapter runs, so it adds no observed
        // request, and both accepted replies form the expected row.
        z.object({
          observed: z.tuple([
            z.object({
              method: z.literal("GET"),
              url: z.literal("/admin/api/credentials/usage?enabled=true"),
              accept: z.literal("application/json"),
              authorization: z.literal("Bearer gk-wire"),
            }),
            z.object({
              method: z.literal("GET"),
              url: z.literal("/admin/api/credentials/usage?enabled=true"),
              accept: z.literal("application/json"),
              authorization: z.null(),
            }),
          ]),
          withKey: z.object({ error: z.undefined().optional(), rows: z.tuple([usageRow]) }),
          withoutKey: z.object({
            error: z.undefined().optional(),
            rows: z.tuple([usageRow]),
          }),
          userinfo: z.object({
            error: z.object({ code: z.literal("network") }),
            rows: z.tuple([]),
          }),
        }).parse({
          observed,
          withKey,
          withoutKey,
          userinfo: { error: userinfo.error, rows: userinfo.rows },
        });
        // The refused URL's credentials and the connection key never ride into the diagnostics.
        const detail = userinfo.error?.detail ?? "";
        expect(detail).not.toContain("gk-wire");
        expect(detail).not.toContain("user:pass");
      },
    );
  });

  it("refuses to follow a 302 and reports its status without rows", async () => {
    let redirectedHits = 0;
    await withLoopbackServer(
      (request, response) => {
        if (request.url === "/redirected") {
          redirectedHits++;
          response.writeHead(200, { "content-type": "application/json" });
          response.end(JSON.stringify(usage));
          return;
        }
        response.writeHead(302, { location: "/redirected" });
        response.end();
      },
      async (baseURL) => {
        writeConfig(baseURL);
        const fetched = await fetchEnrolled();

        // The client never follows the redirect: the 302 is the failure it reports, the final
        // route is never asked, and no rows come back.
        z.object({
          error: z.object({ code: z.literal("provider_error"), status: z.literal(302) }),
          rows: z.tuple([]),
          redirectedHits: z.literal(0),
        }).parse({ error: fetched.error, rows: fetched.rows, redirectedHits });
      },
    );
  });

  it("reports a 403 denial with the fixed access hint and never the reply body", async () => {
    await withLoopbackServer(
      (_request, response) => {
        response.writeHead(403, { "content-type": "text/plain" });
        response.end("secret-denied-marker: the gateway refused this key");
      },
      async (baseURL) => {
        writeConfig(baseURL);
        const fetched = await fetchEnrolled();

        z.object({
          error: z.object({ code: z.literal("provider_error"), status: z.literal(403) }),
          rows: z.tuple([]),
        }).parse(fetched);
        // The fixed hint names the remedy; the reply body and its secret marker never ride along.
        const detail = fetched.error?.detail ?? "";
        expect(detail).toContain("check that the connection's apiKey has management permission");
        expect(detail).not.toContain("secret-denied-marker");
      },
    );
  });

  it("reports a 429 with its status and a retry time from Retry-After", async () => {
    await withLoopbackServer(
      (_request, response) => {
        response.writeHead(429, { "content-type": "text/plain", "retry-after": "3" });
        response.end("slow down");
      },
      async (baseURL) => {
        writeConfig(baseURL);
        const before = Date.now();
        const fetched = await fetchEnrolled();
        const after = Date.now();

        z.object({
          error: z.object({ code: z.literal("rate_limited"), status: z.literal(429) }),
          rows: z.tuple([]),
        }).parse(fetched);
        // The retry time is the mapping's now plus the header's three seconds, within the test's
        // own before/after bounds.
        const retryAtMs = fetched.error?.retryAtMs;
        z.number().parse(retryAtMs);
        expect(retryAtMs).toBeGreaterThanOrEqual(before + 3000);
        expect(retryAtMs).toBeLessThanOrEqual(after + 3000);
      },
    );
  });

  it.each([
    { status: 200, headers: { "content-type": "application/json" } },
    { status: 429, headers: { "content-type": "text/plain", "retry-after": "3" } },
  ])(
    "reports an oversized $status reply as bad_response without status, retry or size hint",
    async ({ status, headers }) => {
      await withLoopbackServer(
        (_request, response) => {
          // The client refuses the body past the cap and drops the connection mid-write, so a
          // write error on this side is expected and never fails the test.
          response.on("error", () => {});
          response.writeHead(status, headers);
          response.end("x".repeat(2 * 1024 * 1024 + 1));
        },
        async (baseURL) => {
          writeConfig(baseURL);
          const fetched = await fetchEnrolled();

          // The cap refusal is a plain bad_response: no status, no retry time and no size hint of
          // its own, and no rows — even the 429 with a Retry-After keeps none of those.
          z.object({
            error: z.object({
              code: z.literal("bad_response"),
              status: z.undefined().optional(),
              retryAtMs: z.undefined().optional(),
            }),
            rows: z.tuple([]),
          }).parse(fetched);
          const detail = fetched.error?.detail ?? "";
          expect(detail).not.toContain("2097153");
          expect(detail).not.toContain("exceeded");
          expect(detail).not.toContain("byte");
        },
      );
    },
  );

  it("reports an invalid JSON and a wrong-shaped 200 reply as bad_response", async () => {
    let body = "{not json";
    await withLoopbackServer(
      (_request, response) => {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(body);
      },
      async (baseURL) => {
        writeConfig(baseURL);
        // Both replies stay under the cap: the first is not JSON at all, the second parses but is
        // not the usage shape, and both are the same plain bad_response without rows.
        const notJson = await fetchEnrolled();
        z.object({
          error: z.object({ code: z.literal("bad_response") }),
          rows: z.tuple([]),
        }).parse(notJson);

        body = JSON.stringify({ not: "a credential" });
        const wrongShape = await fetchEnrolled();
        z.object({
          error: z.object({ code: z.literal("bad_response") }),
          rows: z.tuple([]),
        }).parse(wrongShape);
      },
    );
  });

  it("reports a stalled reply as a timeout once the request deadline passes", async () => {
    let sawRequest = false;
    let sawHeaders = false;
    await withLoopbackServer(
      (_request, response) => {
        sawRequest = true;
        response.writeHead(200, { "content-type": "application/json" });
        response.flushHeaders();
        sawHeaders = response.headersSent;
        // The body never arrives: the request deadline aborts it, headers and all.
      },
      async (baseURL) => {
        writeConfig(baseURL);
        const fetched = await fetchEnrolled({ requestTimeoutMs: 750 });

        // The server saw the request and sent headers; the provider still reports the timeout,
        // with no rows and no fixture content or key in the diagnostics.
        z.object({
          sawRequest: z.literal(true),
          sawHeaders: z.literal(true),
          error: z.object({ code: z.literal("timeout") }),
          rows: z.tuple([]),
        }).parse({ sawRequest, sawHeaders, error: fetched.error, rows: fetched.rows });
        const detail = fetched.error?.detail ?? "";
        expect(detail).not.toContain("gk-wire");
      },
    );
  });
});
