import { AllowAllAccessPolicy, SingleUserIdentityProvider, SystemClock } from "@fdash/adapters-node";
import {
  InMemoryBookmarkRepository,
  InMemoryRootRegistry,
  InMemoryTabSetRepository,
  InMemoryUserDataStore,
  InMemoryUserSettingsRepository,
  RecordingLogger,
} from "@fdash/application/testing";
import { BookmarksResponseSchema, CSRF_HEADER, TabSetSchema } from "@fdash/contracts";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createCore } from "../../../core/bootstrap.ts";
import { jobTestDeps } from "../../../test-support/job-test-deps.ts";
import { createHttpServer } from "../create-http-server.ts";

describe("tab set and bookmark routes", () => {
  let app: FastifyInstance;
  let deps: ReturnType<typeof jobTestDeps>;

  beforeEach(async () => {
    deps = jobTestDeps(new SystemClock());
    const core = createCore({
      roots: new InMemoryRootRegistry([]),
      identity: new SingleUserIdentityProvider(),
      access: new AllowAllAccessPolicy(),
      logger: new RecordingLogger(),
      clock: new SystemClock(),
      settings: new InMemoryUserSettingsRepository(),
      tabSets: new InMemoryTabSetRepository(),
      bookmarks: new InMemoryBookmarkRepository(),
      userData: new InMemoryUserDataStore([]),
      ...deps,
    });
    app = await createHttpServer(core, { publicUrl: null, version: "test", osPaths: [] });
    await app.ready();
  });
  afterEach(async () => app.close());

  const send = (method: "PUT" | "DELETE", url: string, body?: unknown, ifMatch?: string) =>
    app.inject({
      method,
      url: `/api/v1${url}`,
      headers: { [CSRF_HEADER]: "1", ...(ifMatch === undefined ? {} : { "if-match": ifMatch }) },
      ...(body === undefined ? {} : { payload: body as Record<string, unknown> }),
    });
  const path = (rootId: string, ...segments: string[]) => ({ rootId, segments });
  const workSet = { name: "Work", panels: [[path("media", "Movies")], [path("backup")]] };

  it("creates a tab set without If-Match, replaces and deletes it by revision", async () => {
    const created = await send("PUT", "/me/tab-sets/work", workSet);
    expect(created.statusCode, created.body).toBe(200);
    expect(created.headers.etag).toBe('"1"');
    expect(TabSetSchema.parse(created.json())).toMatchObject({ id: "work", name: "Work", revision: 1 });
    const renamed = await send("PUT", "/me/tab-sets/work", { ...workSet, name: "Job" }, '"1"');
    expect(TabSetSchema.parse(renamed.json()).revision).toBe(2);
    const listed = await app.inject({ method: "GET", url: "/api/v1/me/tab-sets" });
    expect(listed.json()).toEqual({ tabSets: [TabSetSchema.parse(renamed.json())] });
    expect((await send("DELETE", "/me/tab-sets/work", undefined, '"2"')).statusCode).toBe(204);
    expect((await app.inject({ method: "GET", url: "/api/v1/me/tab-sets" })).json()).toEqual({ tabSets: [] });
    expect(deps.events.ofType("tabSets.changed").map((event) => event.revision)).toEqual([1, 2, undefined]);
  });

  it("answers CONFLICT for a stale revision or an existing set, and requires If-Match to delete", async () => {
    await send("PUT", "/me/tab-sets/work", workSet);
    const again = await send("PUT", "/me/tab-sets/work", workSet);
    expect(again.statusCode).toBe(409);
    expect(again.json()).toMatchObject({ error: { code: "CONFLICT", details: { currentRevision: 1 } } });
    expect((await send("DELETE", "/me/tab-sets/work", undefined, '"5"')).statusCode).toBe(409);
    const missing = await send("DELETE", "/me/tab-sets/work");
    expect(missing.json()).toMatchObject({ error: { details: { reason: "ifMatchRequired" } } });
    expect((await send("PUT", "/me/tab-sets/work", { ...workSet, extra: 1 })).statusCode).toBe(400);
  });

  it("reads and replaces bookmarks by revision", async () => {
    const empty = await app.inject({ method: "GET", url: "/api/v1/me/bookmarks" });
    expect(empty.headers.etag).toBe('"0"');
    expect(BookmarksResponseSchema.parse(empty.json())).toEqual({ revision: 0, bookmarks: [] });
    const list = [{ path: path("media", "Movies"), label: "Films" }, { path: path("backup") }];
    const saved = await send("PUT", "/me/bookmarks", { bookmarks: list }, '"0"');
    expect(saved.statusCode, saved.body).toBe(200);
    expect(saved.json()).toEqual({ revision: 1, bookmarks: list });
    const stale = await send("PUT", "/me/bookmarks", { bookmarks: [] }, '"0"');
    expect(stale.statusCode).toBe(409);
    expect((await send("PUT", "/me/bookmarks", { bookmarks: [] })).statusCode).toBe(400);
    const badLabel = await send(
      "PUT",
      "/me/bookmarks",
      { bookmarks: [{ path: path("media"), label: "" }] },
      '"1"',
    );
    expect(badLabel.statusCode).toBe(400);
    expect(deps.events.ofType("bookmarks.changed").map((event) => event.revision)).toEqual([1]);
  });
});
