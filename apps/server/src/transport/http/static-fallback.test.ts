import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AllowAllAccessPolicy, SingleUserIdentityProvider, SystemClock } from "@fdash/adapters-node";
import {
  InMemoryBookmarkRepository,
  InMemoryRootRegistry,
  InMemoryTabSetRepository,
  InMemoryUserSettingsRepository,
  RecordingLogger,
} from "@fdash/application/testing";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCore } from "../../core/bootstrap.ts";
import { jobTestDeps } from "../../test-support/job-test-deps.ts";
import { createTempDir, type TempDir } from "../../test-support/temp-dir.ts";
import { createHttpServer } from "./create-http-server.ts";

describe("serving the web app", () => {
  let web: TempDir;
  let app: FastifyInstance;

  beforeAll(async () => {
    web = createTempDir("web");
    mkdirSync(join(web.path, "assets"));
    writeFileSync(join(web.path, "index.html"), "<!doctype html><title>fdash</title>");
    writeFileSync(join(web.path, "assets", "app-1.js"), "export {};");
    writeFileSync(join(web.path, "sw.js"), "self.addEventListener('fetch', () => {});");
    writeFileSync(join(web.path, "manifest.webmanifest"), '{"name":"fdash"}');
    const core = createCore({
      roots: new InMemoryRootRegistry([]),
      identity: new SingleUserIdentityProvider(),
      access: new AllowAllAccessPolicy(),
      logger: new RecordingLogger(),
      clock: new SystemClock(),
      settings: new InMemoryUserSettingsRepository(),
      tabSets: new InMemoryTabSetRepository(),
      bookmarks: new InMemoryBookmarkRepository(),
      ...jobTestDeps(new SystemClock()),
    });
    app = await createHttpServer(core, {
      publicUrl: null,
      version: "test",
      osPaths: [],
      staticDir: web.path,
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    web.remove();
  });

  it("answers page navigations to any path with index.html", async () => {
    const page = await app.inject({
      method: "GET",
      url: "/media/Movies",
      headers: { "sec-fetch-dest": "document" },
    });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain("<title>fdash</title>");
    const old = await app.inject({ method: "GET", url: "/media/v1.0", headers: { accept: "text/html,*/*" } });
    expect(old.statusCode).toBe(200);
  });

  it("answers loads of folder addresses (/files/...) with index.html that no cache keeps (brief 11.12)", async () => {
    for (const url of [
      "/files",
      "/files/",
      "/files/media/Deep/level%201",
      "/files/work/50%2525%20off%20%231%3F",
      "/files/media/a.zip//acme-zip.zip:/dir",
      "/files/media/%C3%A9t%C3%A9/bad%2580",
    ]) {
      const page = await app.inject({ method: "GET", url, headers: { "sec-fetch-dest": "document" } });
      expect(page.statusCode, url).toBe(200);
      expect(page.body, url).toContain("<title>fdash</title>");
      expect(page.headers["cache-control"], url).toBe("no-cache");
    }
    // A reload under the service worker: it passes the page load on with the destination `empty`.
    const relayed = await app.inject({
      method: "GET",
      url: "/files/work/src",
      headers: { "sec-fetch-dest": "empty", "sec-fetch-mode": "navigate" },
    });
    expect(relayed.statusCode).toBe(200);
    expect(relayed.body).toContain("<title>fdash</title>");
    // The API under its own prefix is never answered with the page.
    const api = await app.inject({
      method: "GET",
      url: "/api/v1/files/nothing",
      headers: { "sec-fetch-dest": "document" },
    });
    expect(api.statusCode).toBe(404);
    expect(api.json()).toMatchObject({ error: { code: "NOT_FOUND" } });
  });

  it("answers a missing asset with 404, so an old client notices and reloads (G40)", async () => {
    expect((await app.inject({ method: "GET", url: "/assets/app-1.js" })).statusCode).toBe(200);
    const chunk = await app.inject({
      method: "GET",
      url: "/assets/app-0.js",
      headers: { "sec-fetch-dest": "script" },
    });
    expect(chunk.statusCode).toBe(404);
    expect(chunk.json()).toMatchObject({ error: { code: "NOT_FOUND" } });
    const fetched = await app.inject({ method: "GET", url: "/logo.svg", headers: { accept: "*/*" } });
    expect(fetched.statusCode).toBe(404);
  });

  it("never lets an HTTP cache keep the page, the service worker or the manifest (brief 11.9)", async () => {
    for (const url of ["/", "/index.html", "/sw.js", "/manifest.webmanifest"]) {
      const response = await app.inject({ method: "GET", url });
      expect(response.statusCode, url).toBe(200);
      expect(response.headers["cache-control"], url).toBe("no-cache");
    }
    const fallback = await app.inject({
      method: "GET",
      url: "/media/Movies",
      headers: { "sec-fetch-dest": "document" },
    });
    expect(fallback.headers["cache-control"]).toBe("no-cache");
    const worker = await app.inject({ method: "GET", url: "/sw.js" });
    expect(worker.headers["content-type"]).toMatch(/^(text|application)\/javascript/);
    expect(worker.headers["service-worker-allowed"]).toBeUndefined();
    const manifest = await app.inject({ method: "GET", url: "/manifest.webmanifest" });
    expect(manifest.headers["content-type"]).toMatch(/^application\/manifest\+json/);
  });

  it("lets browsers keep hashed assets for good", async () => {
    const asset = await app.inject({ method: "GET", url: "/assets/app-1.js" });
    expect(asset.headers["cache-control"]).toBe("public, max-age=31536000, immutable");
  });
});
