import { AllowAllAccessPolicy, SingleUserIdentityProvider, SystemClock } from "@fdash-app/adapters-node";
import {
  discovered,
  FakePluginHostPool,
  InMemoryPluginDiscovery,
  InMemoryPluginPackageManager,
  InMemoryPluginStateRepository,
  InMemoryRootRegistry,
  InMemoryUserDataStore,
  InMemoryUserSettingsRepository,
  RecordingLogger,
  testPluginManifest,
} from "@fdash-app/application/testing";
import {
  CSRF_HEADER,
  ListPluginsResponseSchema,
  PluginChangeResponseSchema,
  StagedPluginSchema,
} from "@fdash-app/contracts";
import { type Core, createCore } from "@fdash-app/core-api";
import { unwrap } from "@fdash-app/domain";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { jobTestDeps } from "../../../test-support/job-test-deps.ts";
import { createHttpServer } from "../create-http-server.ts";

describe("plugin package routes (OQ-4, API 4.2.0)", () => {
  let app: FastifyInstance;
  let core: Core;
  let packages: InMemoryPluginPackageManager;

  beforeEach(async () => {
    const deps = jobTestDeps(new SystemClock());
    packages = new InMemoryPluginPackageManager();
    packages.builtin.add("checksum");
    packages.installed.set("tagger", "1.0.0");
    packages.packages.set(
      "movies.fdash-plugin",
      testPluginManifest("movies", {
        name: "Movies",
        permissions: { fs: "read", network: ["api.example.org"] },
      }),
    );
    core = createCore({
      roots: new InMemoryRootRegistry([]),
      identity: new SingleUserIdentityProvider(),
      access: new AllowAllAccessPolicy(),
      logger: new RecordingLogger(),
      clock: new SystemClock(),
      settings: new InMemoryUserSettingsRepository(),
      userData: new InMemoryUserDataStore([]),
      ...deps,
      plugins: {
        ...deps.plugins,
        state: new InMemoryPluginStateRepository(),
        hosts: new FakePluginHostPool(),
        packages,
        discovery: new InMemoryPluginDiscovery([
          discovered(testPluginManifest("checksum")),
          discovered(testPluginManifest("tagger"), "installed"),
        ]),
      },
    });
    unwrap(await core.plugins.load());
    app = await createHttpServer(core, { publicUrl: null, version: "test", osPaths: [] });
    await app.ready();
  });
  afterEach(async () => app.close());

  const upload = (name: string, headers: Record<string, string> = { [CSRF_HEADER]: "1" }) =>
    app.inject({
      method: "POST",
      url: `/api/v1/plugins?name=${encodeURIComponent(name)}`,
      headers: { ...headers, "content-type": "application/octet-stream" },
      payload: Buffer.from("PK\u0003\u0004 package bytes"),
    });

  it("stages a package, then installs it at the next start after the confirmation", async () => {
    const staged = await upload("movies.fdash-plugin");
    expect(staged.statusCode).toBe(200);
    const body = StagedPluginSchema.parse(staged.json());
    expect(body.plugin).toEqual({
      id: "movies",
      name: "Movies",
      version: "1.0.0",
      permissions: { fs: "read", network: ["api.example.org"] },
    });
    const confirmed = await app.inject({
      method: "POST",
      url: `/api/v1/plugins/staged/${body.token}/confirm`,
      headers: { [CSRF_HEADER]: "1" },
    });
    expect(confirmed.statusCode).toBe(200);
    expect(PluginChangeResponseSchema.parse(confirmed.json())).toMatchObject({
      effective: "afterRestart",
      plugin: { id: "movies", status: "disabled", pending: { kind: "install", version: "1.0.0" } },
    });
    const listed = ListPluginsResponseSchema.parse((await app.inject({ url: "/api/v1/plugins" })).json());
    expect(listed.restartRequired).toBe(true);
    expect(listed.plugins.map((plugin) => [plugin.id, plugin.pending?.kind])).toEqual([
      ["checksum", undefined],
      ["tagger", undefined],
      ["movies", "install"],
    ]);
  });

  it("answers the package's problem and requires the CSRF header", async () => {
    expect((await upload("broken.fdash-plugin")).statusCode).toBe(400);
    expect((await upload("movies.fdash-plugin", {})).statusCode).toBe(403);
    const unknown = await app.inject({
      method: "POST",
      url: "/api/v1/plugins/staged/aaaaaaaaaaaaaaaaaaaaaaaa/confirm",
      headers: { [CSRF_HEADER]: "1" },
    });
    expect(unknown.statusCode).toBe(404);
  });

  it("stages a removal with or without its data and cancels it", async () => {
    const removed = await app.inject({
      method: "DELETE",
      url: "/api/v1/plugins/tagger?deleteData=true",
      headers: { [CSRF_HEADER]: "1" },
    });
    expect(removed.statusCode).toBe(200);
    expect(PluginChangeResponseSchema.parse(removed.json()).plugin.pending).toEqual({ kind: "remove" });
    expect(unwrap(await packages.listPending())[0]?.deleteData).toBe(true);
    const cancelled = await app.inject({
      method: "DELETE",
      url: "/api/v1/plugins/tagger/pending",
      headers: { [CSRF_HEADER]: "1" },
    });
    expect(cancelled.statusCode).toBe(204);
    const builtin = await app.inject({
      method: "DELETE",
      url: "/api/v1/plugins/checksum",
      headers: { [CSRF_HEADER]: "1" },
    });
    expect(builtin.statusCode).toBe(409);
  });
});
