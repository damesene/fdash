import { AllowAllAccessPolicy, SingleUserIdentityProvider, SystemClock } from "@fdash-app/adapters-node";
import {
  InMemoryRootRegistry,
  InMemoryUserDataStore,
  InMemoryUserSettingsRepository,
  RecordingLogger,
} from "@fdash-app/application/testing";
import { CSRF_HEADER, RestartStateSchema } from "@fdash-app/contracts";
import { type Core, createCore } from "@fdash-app/core-api";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { jobTestDeps } from "../../../test-support/job-test-deps.ts";
import { createHttpServer } from "../create-http-server.ts";

describe("restart routes (brief 8.4, API 4.2.0)", () => {
  let app: FastifyInstance;
  let core: Core;
  let restarts: number;

  beforeEach(async () => {
    restarts = 0;
    const deps = jobTestDeps(new SystemClock());
    core = createCore({
      roots: new InMemoryRootRegistry([]),
      identity: new SingleUserIdentityProvider(),
      access: new AllowAllAccessPolicy(),
      logger: new RecordingLogger(),
      clock: new SystemClock(),
      settings: new InMemoryUserSettingsRepository(),
      userData: new InMemoryUserDataStore([]),
      ...deps,
      lifecycle: {
        startId: "start-test",
        restart: async () => {
          restarts += 1;
        },
      },
    });
    app = await createHttpServer(core, { publicUrl: null, version: "test", osPaths: [] });
    await app.ready();
  });
  afterEach(async () => app.close());

  const call = (method: "GET" | "POST" | "DELETE", body?: unknown) =>
    app.inject({
      method,
      url: "/api/v1/system/restart",
      headers: method === "GET" ? {} : { [CSRF_HEADER]: "1" },
      ...(body === undefined ? {} : { payload: body as Record<string, unknown> }),
    });

  it("answers the idle state with the start id", async () => {
    const response = await call("GET");
    expect(response.statusCode).toBe(200);
    expect(RestartStateSchema.parse(response.json())).toEqual({
      status: "idle",
      pendingChanges: false,
      runningJobs: 0,
      startId: "start-test",
    });
  });

  it("restarts at once after jobs when nothing runs, and refuses a second request", async () => {
    const response = await call("POST", { mode: "afterJobs" });
    expect(response.statusCode).toBe(200);
    expect(RestartStateSchema.parse(response.json())).toMatchObject({
      status: "restarting",
      mode: "afterJobs",
    });
    await core.restart?.settled();
    expect(restarts).toBe(1);
    expect((await call("POST", { mode: "now" })).statusCode).toBe(409);
    expect((await call("DELETE")).statusCode).toBe(409);
  });

  it("refuses an unknown mode and a request without the CSRF header", async () => {
    expect((await call("POST", { mode: "later" })).statusCode).toBe(400);
    const unguarded = await app.inject({
      method: "POST",
      url: "/api/v1/system/restart",
      payload: { mode: "now" },
    });
    expect(unguarded.statusCode).toBe(403);
    expect(restarts).toBe(0);
  });
});
