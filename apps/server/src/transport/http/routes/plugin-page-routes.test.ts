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
import { ListPluginsResponseSchema, PluginFileUrlResponseSchema } from "@fdash-app/contracts";
import { type Core, createCore } from "@fdash-app/core-api";
import { unwrap } from "@fdash-app/domain";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { jobTestDeps } from "../../../test-support/job-test-deps.ts";
import { createHttpServer } from "../create-http-server.ts";

const TEXT_PATH = encodeURIComponent("/media/docs/a.txt");

function viewerPlugin(id: string, fs: "none" | "read"): PluginManifestInfo {
  const base = testPluginManifest(id);
  return {
    ...base,
    entry: { runtime: "js" },
    permissions: { fs, network: [] },
    contributes: {
      ...base.contributes,
      viewers: [
        {
          id: `${id}.view`,
          title: "Text",
          page: "ui/index.html",
          fileTypes: ["text"],
          extensions: [".txt"],
          mimeTypes: ["text/*"],
          mobile: true,
        },
      ],
      fileTypes: [
        {
          id: "text",
          title: "Text",
          extensions: [".txt"],
          mimeTypes: [],
          icon: "t.svg",
          iconSvg: "<svg/>",
          content: [],
        },
      ],
    },
  };
}

describe("plugin page routes", () => {
  let app: FastifyInstance;
  let core: Core;
  let clock: FakeClock;

  beforeEach(async () => {
    clock = new FakeClock();
    const deps = jobTestDeps(clock);
    const media = new InMemoryVfs({ rootId: "media" as never, clock }).seedFile("/docs/a.txt", "hello world");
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
        discovery: new InMemoryPluginDiscovery([
          discovered(viewerPlugin("text", "read")),
          discovered(viewerPlugin("blind", "none")),
        ]),
        assets: new InMemoryPluginAssetReader()
          .seed("/plugins/text", "ui/index.html", "<p>page</p>")
          .seed("/plugins/text", "ui/app.js", "run()")
          .seed("/plugins/text", "server.js", "secret()"),
        urlSigner: new HmacUrlSigner(),
      },
    });
    unwrap(await core.plugins.load());
    app = await createHttpServer(core, { publicUrl: null, version: "test", osPaths: [] });
    await app.ready();
  });
  afterEach(async () => app.close());

  const get = (url: string, headers: Record<string, string> = {}) =>
    app.inject({ method: "GET", url: `/api/v1${url}`, headers });

  const fileUrl = async (plugin = "text") =>
    PluginFileUrlResponseSchema.parse((await get(`/plugins/${plugin}/file-url?path=${TEXT_PATH}`)).json());

  it("lists viewers and file types with the plugin", async () => {
    const listed = ListPluginsResponseSchema.parse((await get("/plugins")).json());
    const text = listed.plugins.find((plugin) => plugin.id === "text");
    expect(text?.viewers).toEqual([
      {
        id: "text.view",
        title: "Text",
        page: "ui/index.html",
        fileTypes: ["text"],
        extensions: [".txt"],
        mimeTypes: ["text/*"],
        mobile: true,
      },
    ]);
    expect(text?.fileTypes).toEqual([
      { id: "text", title: "Text", extensions: [".txt"], mimeTypes: [], iconSvg: "<svg/>" },
    ]);
  });

  it("serves page files under the sandbox CSP, readable from an opaque origin and cached for good", async () => {
    const response = await get("/plugins/text/1.0.0/assets/ui/index.html");
    expect(response.statusCode).toBe(200);
    expect(response.body).toBe("<p>page</p>");
    expect(response.headers["content-type"]).toBe("text/html; charset=utf-8");
    expect(response.headers["content-security-policy"]).toMatch(/^sandbox allow-scripts; default-src 'none'/);
    expect(response.headers["content-security-policy"]).toContain("frame-ancestors 'self'");
    expect(response.headers["access-control-allow-origin"]).toBe("*");
    expect(response.headers["x-content-type-options"]).toBe("nosniff");
    expect(response.headers["cache-control"]).toBe("public, max-age=31536000, immutable");
    const head = await app.inject({ method: "HEAD", url: "/api/v1/plugins/text/1.0.0/assets/ui/app.js" });
    expect(head.statusCode).toBe(200);
    expect(head.headers["content-type"]).toBe("text/javascript; charset=utf-8");
    expect(head.headers["content-length"]).toBe("5");
  });

  it("serves nothing outside the page folders, of another version or through dot segments", async () => {
    for (const url of [
      "/plugins/text/1.0.0/assets/server.js",
      "/plugins/text/2.0.0/assets/ui/index.html",
      "/plugins/blind/1.0.0/assets/ui/index.html",
      "/plugins/text/1.0.0/assets/ui/%2E%2E/server.js",
      "/plugins/text/1.0.0/assets/ui/..%2Fserver.js",
    ]) {
      const response = await get(url);
      expect([400, 404], url).toContain(response.statusCode);
      expect(response.body).not.toContain("secret");
      // Errors are still served under the sandbox policy.
      expect(response.headers["content-security-policy"]).toMatch(/^sandbox allow-scripts/);
    }
  });

  it("reads a file by capability URL without cookies, in ranges, from any origin", async () => {
    const grant = await fileUrl();
    expect(grant.expiresInSeconds).toBe(3600);
    const whole = await get(`/fs/cap?token=${grant.token}`);
    expect(whole.statusCode).toBe(200);
    expect(whole.body).toBe("hello world");
    expect(whole.headers["access-control-allow-origin"]).toBe("*");
    expect(whole.headers["cross-origin-resource-policy"]).toBe("cross-origin");
    expect(whole.headers["content-security-policy"]).toMatch(/^sandbox;/);
    expect(whole.headers["content-type"]).toBe("text/plain; charset=utf-8");
    expect(whole.headers["set-cookie"]).toBeUndefined();
    const part = await get(`/fs/cap?token=${grant.token}`, { range: "bytes=6-" });
    expect(part.statusCode).toBe(206);
    expect(part.body).toBe("world");
    expect(part.headers["content-range"]).toBe("bytes 6-10/11");
    expect(part.headers["access-control-expose-headers"]).toContain("content-range");
    const preflight = await app.inject({ method: "OPTIONS", url: `/api/v1/fs/cap?token=${grant.token}` });
    expect(preflight.statusCode).toBe(204);
    expect(preflight.headers["access-control-allow-headers"]).toBe("range");
  });

  it("refuses expired, forged and foreign tokens and those of a disabled plugin", async () => {
    const grant = await fileUrl();
    const foreign = new HmacUrlSigner().sign(
      JSON.stringify({ v: 1, p: "/media/docs/a.txt", u: "owner", g: "text", e: 9e15 }),
    );
    for (const token of [foreign, `${grant.token.slice(0, -2)}AA`]) {
      const response = await get(`/fs/cap?token=${token}`);
      expect(response.statusCode).toBe(403);
      expect(response.headers["access-control-allow-origin"]).toBe("*");
    }
    unwrap(await core.plugins.disable("text"));
    expect((await get(`/fs/cap?token=${grant.token}`)).statusCode).toBe(403);
    unwrap(await core.plugins.enable("text"));
    expect((await get(`/fs/cap?token=${grant.token}`)).statusCode).toBe(200);
    clock.advance(3600 * 1000);
    expect((await get(`/fs/cap?token=${grant.token}`)).statusCode).toBe(403);
  });

  it("gives file URLs only to plugins that may read files", async () => {
    const response = await get(`/plugins/blind/file-url?path=${TEXT_PATH}`);
    expect(response.statusCode).toBe(403);
    expect((await get(`/plugins/none/file-url?path=${TEXT_PATH}`)).statusCode).toBe(404);
  });
});
