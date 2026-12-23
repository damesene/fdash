import { AllowAllAccessPolicy, HmacUrlSigner, SingleUserIdentityProvider } from "@fdash-app/adapters-node";
import type { PluginManifestInfo } from "@fdash-app/application";
import {
  discovered,
  FakeClock,
  FakePluginHostPool,
  InMemoryPluginDiscovery,
  InMemoryRenditionCache,
  InMemoryRootRegistry,
  InMemoryUserDataStore,
  InMemoryUserSettingsRepository,
  InMemoryVfs,
  RecordingLogger,
  testPluginManifest,
} from "@fdash-app/application/testing";
import { CSRF_HEADER, routes } from "@fdash-app/contracts";
import { createCore } from "@fdash-app/core-api";
import { domainError, err, ok, unwrap } from "@fdash-app/domain";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { jobTestDeps } from "../../../test-support/job-test-deps.ts";
import { createHttpServer } from "../create-http-server.ts";

const PNG = { segments: ["photo.png"], rootId: "media" };
const TXT = { segments: ["notes.txt"], rootId: "media" };

function thumbnails(): PluginManifestInfo {
  const base = testPluginManifest("thumbs", { capabilities: { requires: [], uses: ["renditions"] } });
  return {
    ...base,
    contributes: {
      ...base.contributes,
      renditions: [{ id: "image", fileTypes: [], extensions: [".png", ".txt"] }],
    },
  };
}

describe("rendition routes", () => {
  let app: FastifyInstance;
  let hosts: FakePluginHostPool;

  beforeEach(async () => {
    const clock = new FakeClock();
    const deps = jobTestDeps(clock);
    hosts = new FakePluginHostPool();
    hosts.behaviour = (request) => {
      if (request.call.method !== "renditions.render") return ok(undefined);
      if (request.call.sourceName === "notes.txt") {
        return err(domainError("PLUGIN_ERROR", "Not an image", { reason: "invalidInput" }));
      }
      return ok({
        format: "webp",
        width: 4,
        height: 3,
        placeholder: { format: "thumbhash", value: "AQI=" },
        bytes: (async function* () {
          yield new Uint8Array([82, 73, 70, 70]);
        })(),
      });
    };
    const media = new InMemoryVfs({ rootId: "media" as never, clock })
      .seedFile("/photo.png", "png")
      .seedFile("/notes.txt", "text");
    const core = createCore({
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
        hosts,
        discovery: new InMemoryPluginDiscovery([discovered(thumbnails())]),
        urlSigner: new HmacUrlSigner(),
        renditionCache: new InMemoryRenditionCache(),
      },
    });
    unwrap(await core.plugins.load());
    app = await createHttpServer(core, { publicUrl: null, version: "test", osPaths: [] });
    await app.ready();
  });
  afterEach(async () => app.close());

  const hints = async (paths: unknown[]) => {
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/fs/hints",
      headers: { [CSRF_HEADER]: "1" },
      payload: { items: paths.map((path) => ({ path, rendition: true })), edge: 100 },
    });
    expect(response.statusCode, response.body).toBe(200);
    return routes.fileHints.response.parse(response.json()).items;
  };
  const tokenOf = (hint: { rendition?: { token?: string | undefined } | undefined } | undefined) =>
    hint?.rendition?.token ?? "";

  it("serves a rendition as an image any origin may read and the browser keeps until its token expires", async () => {
    const [hint] = await hints([PNG]);
    expect(hint?.rendition).toMatchObject({ state: "available", edge: 128 });
    const response = await app.inject({ method: "GET", url: `/api/v1/fs/rendition?token=${tokenOf(hint)}` });
    expect(response.statusCode).toBe(200);
    expect([...response.rawPayload]).toEqual([82, 73, 70, 70]);
    expect(response.headers).toMatchObject({
      "content-type": "image/webp",
      // Made at midnight, the token lives 24 hours (ADR-0034 amendment 2026-12-23).
      "cache-control": "private, max-age=86400, immutable",
      "access-control-allow-origin": "*",
      "x-content-type-options": "nosniff",
      "cross-origin-resource-policy": "cross-origin",
    });
    const [ready] = await hints([PNG]);
    expect(ready?.rendition).toEqual({
      state: "ready",
      token: tokenOf(hint),
      edge: 128,
      placeholder: { format: "thumbhash", value: "AQI=" },
      // Smaller than its bucket, so the rendition is the whole image at its own size.
      pixelSize: { width: 4, height: 3 },
    });
  });

  it("answers a file the plugin cannot render once, and remembers it", async () => {
    const [hint] = await hints([TXT]);
    const response = await app.inject({ method: "GET", url: `/api/v1/fs/rendition?token=${tokenOf(hint)}` });
    expect(response.statusCode).toBe(501);
    expect(response.headers["cache-control"]).toBe("private, max-age=300");
    const [failed] = await hints([TXT]);
    expect(failed?.rendition).toEqual({ state: "failed", edge: 128 });
  });

  it("refuses a token it did not sign", async () => {
    const response = await app.inject({ method: "GET", url: "/api/v1/fs/rendition?token=abc.def" });
    expect(response.statusCode).toBe(403);
    expect(hosts.calls).toEqual([]);
  });
});
