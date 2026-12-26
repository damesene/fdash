import { USER_SETTINGS_DEFAULTS } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { createHttpCoreClient } from "./http-core-client.ts";
import type { FetchFunction } from "./http-route-transport.ts";

function respond(
  status: number,
  body: unknown,
): { fetch: FetchFunction; calls: { url: string; init: RequestInit }[] } {
  const calls: { url: string; init: RequestInit }[] = [];
  return {
    calls,
    fetch: (url, init) => {
      calls.push({ url, init });
      const text = typeof body === "string" ? body : JSON.stringify(body);
      return Promise.resolve(
        new Response(text, {
          status,
          headers: {
            "content-type": "application/json",
            "x-fdash-api-version": "1.0.0",
            "x-fdash-build": "b7",
          },
        }),
      );
    },
  };
}

const root = {
  path: { rootId: "media", segments: [] },
  label: "Media",
  capabilities: {
    writable: true,
    caseSensitive: true,
    supportsSymlinks: true,
    supportsPosixPermissions: true,
  },
};

describe("HttpCoreClient", () => {
  it("reports the server's API and build version from every response", async () => {
    const client = createHttpCoreClient({ fetch: respond(200, { roots: [root] }).fetch });
    const seen: unknown[] = [];
    client.onServerVersions((versions) => seen.push(versions));
    await client.listRoots();
    expect(seen).toEqual([{ apiVersion: "1.0.0", build: "b7" }]);
  });

  it("lists roots from the versioned API and validates the response", async () => {
    const server = respond(200, { roots: [root] });
    const result = await createHttpCoreClient({ fetch: server.fetch }).listRoots();
    expect(result).toEqual({ ok: true, value: { roots: [root] } });
    expect(server.calls[0]?.url).toBe("/api/v1/roots");
    expect(server.calls[0]?.init.method).toBe("GET");
  });

  it("lets a request go on without the page only when it is asked to and short enough", async () => {
    const server = respond(200, null);
    const client = createHttpCoreClient({ fetch: server.fetch });
    const params = { id: "demo", screenId: "demo.one" };
    const typed = (value: string) => ({
      params,
      body: { session: "s1", messages: [{ type: "change" as const, id: "0", seen: 1, n: 1, value }] },
    });
    await client.sendScreenMessages(typed("Ada"));
    await client.sendScreenMessages(typed("Ada"), { outlivesPage: true });
    await client.sendScreenMessages(typed("x".repeat(30_000)), { outlivesPage: true });
    expect(server.calls.map(({ init }) => init.keepalive)).toEqual([undefined, true, undefined]);
  });

  it("lists a directory with the path encoded strictly in the query", async () => {
    const listing = { path: { rootId: "media", segments: ["a+b"] }, entries: [], complete: true };
    const server = respond(200, listing);
    const client = createHttpCoreClient({ fetch: server.fetch });
    const result = await client.listDirectory({ query: { path: "/media/a+b%3Ac", hidden: "true" } });
    expect(result).toEqual({ ok: true, value: listing });
    expect(server.calls[0]?.url).toBe("/api/v1/fs/list?path=%2Fmedia%2Fa%2Bb%253Ac&hidden=true");
    // The name filter of type to filter (API 2.3.0) travels encoded like the path.
    await client.listDirectory({ query: { path: "/media", cursor: "c1", filter: "m f&x" } });
    expect(server.calls[1]?.url).toBe("/api/v1/fs/list?path=%2Fmedia&cursor=c1&filter=m%20f%26x");
    expect(client.contentUrl("/media/x y", "inline")).toBe(
      "/api/v1/fs/content?path=%2Fmedia%2Fx%20y&disposition=inline",
    );
  });

  it("reads a listing in parts, each line checked", async () => {
    const lines = [
      { type: "start", path: { rootId: "media", segments: [] } },
      { type: "part", names: ["a"], kinds: "f", sizes: [1], times: [0] },
      { type: "end", count: 1, tag: "t1" },
    ];
    const text = lines.map((line) => `${JSON.stringify(line)}\n`);
    const server = respond(200, text.join(""));
    const client = createHttpCoreClient({ fetch: server.fetch });
    const items: unknown[] = [];
    const read = await client.readListing({ path: "/media", hidden: "true", known: "t0" }, (item) =>
      items.push(item),
    );
    expect(read).toEqual({ ok: true, value: null });
    expect(items).toEqual(lines);
    expect(server.calls[0]?.url).toBe("/api/v1/fs/list/parts?path=%2Fmedia&hidden=true&known=t0");

    const strange = createHttpCoreClient({ fetch: respond(200, `${text[0]}{"type":"news"}\n`).fetch });
    const failed = await strange.readListing({ path: "/media" }, () => undefined);
    expect(failed).toMatchObject({ ok: false, error: { kind: "protocol" } });
    const error = { error: { code: "NOT_FOUND", message: "No such folder" } };
    const missing = createHttpCoreClient({ fetch: respond(404, error).fetch });
    expect(await missing.readListing({ path: "/media/x" }, () => undefined)).toEqual({
      ok: false,
      error: { kind: "api", ...error.error },
    });
  });

  it("ends a listing in parts that its reader gives up on", async () => {
    const start = '{"type":"start","path":{"rootId":"media","segments":[]}}\n';
    const fetch: FetchFunction = (_url, { signal }) => {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(start));
          signal?.addEventListener("abort", () => controller.error(new Error("aborted")));
        },
      });
      return Promise.resolve(new Response(body));
    };
    const given = new AbortController();
    const read = createHttpCoreClient({ fetch }).readListing({ path: "/media" }, () => given.abort(), given);
    expect(await read).toMatchObject({ ok: false, error: { kind: "network" } });
  });

  it("reports a contract mismatch as a protocol error", async () => {
    const result = await createHttpCoreClient({
      fetch: respond(200, { roots: [{ id: "media" }] }).fetch,
    }).listRoots();
    expect(result).toMatchObject({ ok: false, error: { kind: "protocol" } });
  });

  it("maps the error envelope to an api error with its code", async () => {
    const result = await createHttpCoreClient({
      fetch: respond(404, { error: { code: "NOT_FOUND", message: "gone" } }).fetch,
    }).me();
    expect(result).toEqual({
      ok: false,
      error: { kind: "api", code: "NOT_FOUND", message: "gone" },
    });
  });

  it("treats a proxy error page as a network error", async () => {
    const result = await createHttpCoreClient({
      fetch: respond(502, "<html>Bad gateway</html>").fetch,
    }).health();
    expect(result).toMatchObject({ ok: false, error: { kind: "network" } });
  });

  it("reports an unreachable server as a network error", async () => {
    const result = await createHttpCoreClient({
      fetch: () => Promise.reject(new TypeError("Failed to fetch")),
    }).health();
    expect(result).toMatchObject({ ok: false, error: { kind: "network" } });
  });

  it("sends settings changes with If-Match and the CSRF header, and reports conflicts with details", async () => {
    const { fetch, calls } = respond(409, {
      error: { code: "CONFLICT", message: "Changed elsewhere", details: { currentRevision: 4 } },
    });
    const client = createHttpCoreClient({ fetch });
    const result = await client.updateSettings({ body: { showHidden: true }, revision: 3 });
    const headers = calls[0]?.init.headers as Record<string, string>;
    expect(calls[0]?.init.method).toBe("PATCH");
    expect(headers["if-match"]).toBe('"3"');
    expect(headers["x-fdash"]).toBeDefined();
    expect(result).toEqual({
      ok: false,
      error: { kind: "api", code: "CONFLICT", message: "Changed elsewhere", details: { currentRevision: 4 } },
    });
  });

  it("says on a phone that it is one, asked at each call, and nothing elsewhere", async () => {
    const { fetch, calls } = respond(200, { nonsense: true });
    let device: "phone" | undefined = "phone";
    const client = createHttpCoreClient({ fetch, device: () => device });
    await client.getSettings();
    device = undefined;
    await client.getSettings();
    const sent = calls.map(({ init }) => (init.headers as Record<string, string>)["x-fdash-device"]);
    expect(sent).toEqual(["phone", undefined]);
  });

  it("accepts responses with fields added by a newer server (G34)", async () => {
    const settings = { ...USER_SETTINGS_DEFAULTS, fontSize: 14 };
    const { fetch } = respond(200, { revision: 2, settings, sets: { phone: {}, tablet: {} }, syncedAt: 1 });
    const result = await createHttpCoreClient({ fetch }).getSettings();
    expect(result.ok && result.value.revision).toBe(2);
  });
});
