import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AllowAllAccessPolicy, HmacUrlSigner, SingleUserIdentityProvider } from "@fdash-app/adapters-node";
import type { PluginManifestInfo } from "@fdash-app/application";
import {
  discovered,
  FakeClock,
  InMemoryPluginAssetReader,
  InMemoryPluginDiscovery,
  InMemoryRootRegistry,
  InMemoryUserDataStore,
  InMemoryUserSettingsRepository,
  InMemoryVfs,
  RecordingLogger,
  testPluginManifest,
} from "@fdash-app/application/testing";
import {
  API_VERSION,
  API_VERSION_HEADER,
  BUILD_VERSION_HEADER,
  CSRF_HEADER,
  CSRF_HEADER_VALUE,
  encodeQuery,
} from "@fdash-app/contracts";
import { type Core, createCore, createCoreApi } from "@fdash-app/core-api";
import { unwrap } from "@fdash-app/domain";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { jobTestDeps } from "../../test-support/job-test-deps.ts";
import { createTempDir, type TempDir } from "../../test-support/temp-dir.ts";
import { createFetchHandler, type FetchHandler } from "./create-fetch-handler.ts";

const ORIGIN = "fdash://app";

function viewerPlugin(): PluginManifestInfo {
  const base = testPluginManifest("text");
  return {
    ...base,
    entry: { runtime: "js" },
    permissions: { fs: "read", network: [] },
    contributes: {
      ...base.contributes,
      viewers: [
        {
          id: "text.view",
          title: "Text",
          page: "ui/index.html",
          fileTypes: [],
          extensions: [".txt"],
          mimeTypes: [],
          mobile: true,
        },
      ],
    },
  };
}

describe("the fetch transport (the desktop app's fdash: scheme)", () => {
  let temp: TempDir;
  let core: Core;
  let handle: FetchHandler;
  let media: InMemoryVfs;

  beforeAll(async () => {
    temp = createTempDir("fetch-handler");
    const web = join(temp.path, "web");
    mkdirSync(join(web, "assets"), { recursive: true });
    writeFileSync(join(web, "index.html"), "<main>app</main>");
    writeFileSync(join(web, "assets", "app-1.js"), "start()");
    writeFileSync(join(temp.path, "secret.txt"), "secret");
    const clock = new FakeClock();
    const deps = jobTestDeps(clock);
    media = new InMemoryVfs({ rootId: "media" as never, clock }).seedFile("/docs/a.txt", "hello world");
    core = createCore({
      roots: new InMemoryRootRegistry([media]),
      identity: new SingleUserIdentityProvider(),
      access: new AllowAllAccessPolicy(),
      logger: new RecordingLogger(),
      clock,
      settings: new InMemoryUserSettingsRepository(),
      userData: new InMemoryUserDataStore([]),
      ...deps,
      plugins: {
        ...deps.plugins,
        discovery: new InMemoryPluginDiscovery([discovered(viewerPlugin())]),
        assets: new InMemoryPluginAssetReader()
          .seed("/plugins/text", "ui/index.html", "<p>page</p>")
          .seed("/plugins/text", "server.js", "secret()"),
        urlSigner: new HmacUrlSigner(),
      },
    });
    unwrap(await core.plugins.load());
    const api = createCoreApi(core, { version: "9.9.9", clock });
    handle = createFetchHandler(api, { version: "9.9.9", appOrigin: ORIGIN, staticDir: web });
  });
  afterAll(() => temp.remove());

  const request = (path: string, init: RequestInit = {}) => handle(new Request(`${ORIGIN}${path}`, init));
  const contentPath = `/api/v1/fs/content${encodeQuery({ path: "/media/docs/a.txt" })}`;

  it("streams file content with ranges, HEAD and the content policy, and names the versions", async () => {
    const whole = await request(contentPath);
    expect(whole.status).toBe(200);
    expect(await whole.text()).toBe("hello world");
    expect(whole.headers.get("content-security-policy")).toMatch(/^sandbox;/);
    expect(whole.headers.get(API_VERSION_HEADER)).toBe(API_VERSION);
    expect(whole.headers.get(BUILD_VERSION_HEADER)).toBe("9.9.9");
    const part = await request(contentPath, { headers: { range: "bytes=6-" } });
    expect(part.status).toBe(206);
    expect(part.headers.get("content-range")).toBe("bytes 6-10/11");
    expect(await part.text()).toBe("world");
    const outside = await request(contentPath, { headers: { range: "bytes=50-" } });
    expect(outside.status).toBe(416);
    expect(outside.headers.get("content-range")).toBe("bytes */11");
    const head = await request(contentPath, { method: "HEAD" });
    expect(head.status).toBe(200);
    expect(head.headers.get("content-length")).toBe("11");
    expect(await head.text()).toBe("");
  });

  it("answers errors with the contracts' body and status", async () => {
    const missing = await request(`/api/v1/fs/content${encodeQuery({ path: "/media/nothing.txt" })}`);
    expect(missing.status).toBe(404);
    expect(((await missing.json()) as { error: { code: string } }).error.code).toBe("NOT_FOUND");
    const invalid = await request("/api/v1/fs/content?path=a%FF");
    expect(invalid.status).toBe(400);
  });

  it("serves plugin page files sandboxed and capability URLs with their preflight", async () => {
    const page = await request("/api/v1/plugins/text/1.0.0/assets/ui/index.html");
    expect(page.status).toBe(200);
    expect(await page.text()).toBe("<p>page</p>");
    expect(page.headers.get("content-security-policy")).toMatch(/^sandbox allow-scripts;/);
    expect(page.headers.get("access-control-allow-origin")).toBe("*");
    const hidden = await request("/api/v1/plugins/text/1.0.0/assets/server.js");
    expect(hidden.status).toBe(404);
    expect(await hidden.text()).not.toContain("secret");
    const meta = { headers: {} };
    const grant = await createCoreApi(core, { version: "x", clock: new FakeClock() }).handle(
      "pluginFileUrl",
      { params: { id: "text" }, query: { path: "/media/docs/a.txt" } },
      meta,
    );
    if (!grant.ok) throw new Error("no grant");
    const capability = `/api/v1/fs/cap${encodeQuery({ token: grant.value.token })}`;
    const read = await request(capability, { headers: { range: "bytes=0-4" } });
    expect(read.status).toBe(206);
    expect(await read.text()).toBe("hello");
    expect(read.headers.get("access-control-expose-headers")).toContain("content-range");
    const preflight = await request(capability, { method: "OPTIONS" });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-headers")).toBe("range");
  });

  it("takes uploads only from the app's origin with the CSRF header", async () => {
    const path = `/api/v1/fs/upload${encodeQuery({ dir: "/media/docs", name: "new.txt" })}`;
    const put = (headers: Record<string, string>) =>
      request(path, { method: "PUT", headers, body: "uploaded", duplex: "half" });
    expect((await put({})).status).toBe(403);
    expect((await put({ [CSRF_HEADER]: CSRF_HEADER_VALUE, origin: "null" })).status).toBe(403);
    const done = await put({ [CSRF_HEADER]: CSRF_HEADER_VALUE, origin: ORIGIN, "content-length": "8" });
    expect(done.status).toBe(200);
    const back = await request(`/api/v1/fs/content${encodeQuery({ path: "/media/docs/new.txt" })}`);
    expect(await back.text()).toBe("uploaded");
  });

  it("serves the web app with the SPA fallback, never outside its folder and no JSON routes", async () => {
    const index = await request("/");
    expect(await index.text()).toBe("<main>app</main>");
    expect(index.headers.get("content-security-policy")).toContain("default-src 'self'");
    expect(index.headers.get("cache-control")).toBe("no-cache");
    const asset = await request("/assets/app-1.js");
    expect(asset.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    expect(asset.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    const deep = await request("/some/folder", { headers: { accept: "text/html" } });
    expect(await deep.text()).toBe("<main>app</main>");
    expect((await request("/assets/gone.js", { headers: { accept: "text/html" } })).status).toBe(404);
    expect((await request("/%2E%2E/secret.txt")).status).toBe(404);
    expect((await request("/api/v1/roots")).status).toBe(404);
  });
});
