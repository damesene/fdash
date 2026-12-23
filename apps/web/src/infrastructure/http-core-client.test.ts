import { describe, expect, it } from "vitest";
import { HttpCoreClient } from "./http-core-client.ts";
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
    const client = new HttpCoreClient({ fetch: respond(200, { roots: [root] }).fetch });
    const seen: unknown[] = [];
    client.onServerVersions((versions) => seen.push(versions));
    await client.listRoots();
    expect(seen).toEqual([{ apiVersion: "1.0.0", build: "b7" }]);
  });

  it("lists roots from the versioned API and validates the response", async () => {
    const server = respond(200, { roots: [root] });
    const result = await new HttpCoreClient({ fetch: server.fetch }).listRoots();
    expect(result).toEqual({ ok: true, value: { roots: [root] } });
    expect(server.calls[0]?.url).toBe("/api/v1/roots");
    expect(server.calls[0]?.init.method).toBe("GET");
  });

  it("lists a directory with the path encoded strictly in the query", async () => {
    const listing = { path: { rootId: "media", segments: ["a+b"] }, entries: [], complete: true };
    const server = respond(200, listing);
    const client = new HttpCoreClient({ fetch: server.fetch });
    const result = await client.listDirectory("/media/a+b%3Ac", { showHidden: true });
    expect(result).toEqual({ ok: true, value: listing });
    expect(server.calls[0]?.url).toBe("/api/v1/fs/list?path=%2Fmedia%2Fa%2Bb%253Ac&hidden=true");
    // The name filter of type to filter (API 2.3.0) travels encoded like the path.
    await client.listDirectory("/media", { filter: "m f&x", cursor: "c1" });
    expect(server.calls[1]?.url).toBe("/api/v1/fs/list?path=%2Fmedia&cursor=c1&filter=m%20f%26x");
    expect(client.contentUrl("/media/x y", "inline")).toBe(
      "/api/v1/fs/content?path=%2Fmedia%2Fx%20y&disposition=inline",
    );
  });

  it("reports a contract mismatch as a protocol error", async () => {
    const result = await new HttpCoreClient({
      fetch: respond(200, { roots: [{ id: "media" }] }).fetch,
    }).listRoots();
    expect(result).toMatchObject({ ok: false, error: { kind: "protocol" } });
  });

  it("maps the error envelope to an api error with its code", async () => {
    const result = await new HttpCoreClient({
      fetch: respond(404, { error: { code: "NOT_FOUND", message: "gone" } }).fetch,
    }).me();
    expect(result).toEqual({
      ok: false,
      error: { kind: "api", code: "NOT_FOUND", message: "gone" },
    });
  });

  it("treats a proxy error page as a network error", async () => {
    const result = await new HttpCoreClient({
      fetch: respond(502, "<html>Bad gateway</html>").fetch,
    }).health();
    expect(result).toMatchObject({ ok: false, error: { kind: "network" } });
  });

  it("reports an unreachable server as a network error", async () => {
    const result = await new HttpCoreClient({
      fetch: () => Promise.reject(new TypeError("Failed to fetch")),
    }).health();
    expect(result).toMatchObject({ ok: false, error: { kind: "network" } });
  });

  it("sends settings changes with If-Match and the CSRF header, and reports conflicts with details", async () => {
    const { fetch, calls } = respond(409, {
      error: { code: "CONFLICT", message: "Changed elsewhere", details: { currentRevision: 4 } },
    });
    const client = new HttpCoreClient({ fetch });
    const result = await client.updateSettings({ showHidden: true }, 3);
    const headers = calls[0]?.init.headers as Record<string, string>;
    expect(calls[0]?.init.method).toBe("PATCH");
    expect(headers["if-match"]).toBe('"3"');
    expect(headers["x-fdash"]).toBeDefined();
    expect(result).toEqual({
      ok: false,
      error: { kind: "api", code: "CONFLICT", message: "Changed elsewhere", details: { currentRevision: 4 } },
    });
  });

  it("accepts responses with fields added by a newer server (G34)", async () => {
    const settings = {
      theme: "dark",
      dateFormat: "iso",
      sizeFormat: "binary",
      keymap: {},
      defaultConflictPolicy: "ask",
      newTabLocation: "home",
      defaultViewMode: "details",
      defaultSort: { key: "name", dir: "asc" },
      showHidden: false,
      actionBar: { browsing: [], selection: [] },
      defaultViewers: {},
      fontSize: 14,
    };
    const { fetch } = respond(200, { revision: 2, settings, syncedAt: 1 });
    const result = await new HttpCoreClient({ fetch }).getSettings();
    expect(result.ok && result.value.revision).toBe(2);
  });
});
