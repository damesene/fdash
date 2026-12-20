import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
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
import { createHttpServer } from "./create-http-server.ts";

const BASE = fileURLToPath(new URL("../../../../../.test-tmp/", import.meta.url));

describe("serving the web app", () => {
  let web: string;
  let app: FastifyInstance;

  beforeAll(async () => {
    mkdirSync(BASE, { recursive: true });
    web = mkdtempSync(join(BASE, "web-"));
    mkdirSync(join(web, "assets"));
    writeFileSync(join(web, "index.html"), "<!doctype html><title>fdash</title>");
    writeFileSync(join(web, "assets", "app-1.js"), "export {};");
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
    app = await createHttpServer(core, { publicUrl: null, version: "test", osPaths: [], staticDir: web });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    rmSync(web, { recursive: true, force: true });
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
});
