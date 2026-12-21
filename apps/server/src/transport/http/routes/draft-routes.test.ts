import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  AllowAllAccessPolicy,
  LocalRootRegistry,
  SingleUserIdentityProvider,
  SystemClock,
} from "@fdash/adapters-node";
import {
  InMemoryBookmarkRepository,
  InMemoryTabSetRepository,
  InMemoryUserDataStore,
  InMemoryUserSettingsRepository,
  RecordingLogger,
} from "@fdash/application/testing";
import { CSRF_HEADER, JobSchema } from "@fdash/contracts";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createCore } from "../../../core/bootstrap.ts";
import { jobTestDeps } from "../../../test-support/job-test-deps.ts";
import { createTempDir, type TempDir } from "../../../test-support/temp-dir.ts";
import { createHttpServer } from "../create-http-server.ts";

describe("clipboard draft routes", () => {
  let temp: TempDir;
  let app: FastifyInstance;
  let deps: ReturnType<typeof jobTestDeps>;

  beforeEach(async () => {
    temp = createTempDir("draft-routes");
    const media = join(temp.path, "media");
    mkdirSync(join(media, "docs"), { recursive: true });
    mkdirSync(join(media, "one"));
    mkdirSync(join(media, "two"));
    writeFileSync(join(media, "docs", "a.txt"), "aaaa");
    writeFileSync(join(media, "docs", "b.txt"), "bb");
    const clock = new SystemClock();
    deps = jobTestDeps(clock);
    const core = createCore({
      roots: new LocalRootRegistry([{ id: "media", path: media, writable: true }]),
      identity: new SingleUserIdentityProvider(),
      access: new AllowAllAccessPolicy(),
      logger: new RecordingLogger(),
      clock,
      settings: new InMemoryUserSettingsRepository(),
      tabSets: new InMemoryTabSetRepository(),
      bookmarks: new InMemoryBookmarkRepository(),
      userData: new InMemoryUserDataStore([]),
      ...deps,
    });
    await core.coordinator.start();
    app = await createHttpServer(core, { publicUrl: null, version: "test", osPaths: [media] });
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
    temp.remove();
  });

  const post = (url: string, payload: unknown, headers: Record<string, string> = {}) =>
    app.inject({
      method: "POST",
      url: `/api/v1${url}`,
      headers: { [CSRF_HEADER]: "1", ...headers },
      payload: payload as Record<string, unknown>,
    });
  const path = (rootId: string, ...segments: string[]) => ({ rootId, segments });
  const draft = async (kind: "copy" | "cut", ...names: string[]) => {
    const response = await post("/jobs/drafts", {
      kind,
      sources: names.map((name) => path("media", "docs", name)),
    });
    expect(response.statusCode, response.body).toBe(200);
    return JobSchema.parse(response.json());
  };

  it("creates a draft, adds to it and lists it with the jobs", async () => {
    const created = await draft("copy", "a.txt");
    expect(created).toMatchObject({
      status: "draft",
      draft: { kind: "transfer", mode: "copy", sources: [path("media", "docs", "a.txt")] },
    });
    const added = await post(`/jobs/drafts/${created.id}/add`, {
      sources: [path("media", "docs", "b.txt"), path("media", "docs", "a.txt")],
    });
    expect(JobSchema.parse(added.json()).draft).toMatchObject({ kind: "transfer", sources: { length: 2 } });
    const listed = await app.inject({ method: "GET", url: "/api/v1/jobs?status=draft" });
    expect(listed.json()).toMatchObject({
      jobs: [{ id: created.id, label: { kind: "copy", items: { count: 2 } } }],
    });
    expect(deps.events.ofType("job.updated").filter((event) => event.job.id === created.id)).toHaveLength(2);
  });

  it("turns a copy or cut draft into the job of its first paste, refuses a second paste, clears a draft", async () => {
    const copy = await draft("copy", "a.txt");
    const first = JobSchema.parse(
      (
        await post(`/jobs/drafts/${copy.id}/paste`, {
          targetDir: path("media", "one"),
          conflictPolicy: "ask",
        })
      ).json(),
    );
    expect(first.id).toBe(copy.id);
    expect(first.plan?.operations).toEqual([
      { type: "copy", from: path("media", "docs", "a.txt"), to: path("media", "one", "a.txt") },
    ]);
    const second = await post(`/jobs/drafts/${copy.id}/paste`, {
      targetDir: path("media", "two"),
      conflictPolicy: "skip",
    });
    expect(second.statusCode).toBe(409);
    expect(second.json()).toMatchObject({ error: { code: "INVALID_TRANSITION" } });
    const other = await draft("copy", "a.txt");
    const otherJob = await post(`/jobs/drafts/${other.id}/paste`, {
      targetDir: path("media", "two"),
      conflictPolicy: "skip",
    });
    expect(JobSchema.parse(otherJob.json()).id).toBe(other.id);
    const cut = await draft("cut", "b.txt");
    const moved = await post(`/jobs/drafts/${cut.id}/paste`, {
      targetDir: path("media", "one"),
      conflictPolicy: "ask",
    });
    // The two copies hold both slots of the root, so the move waits.
    expect(JobSchema.parse(moved.json())).toMatchObject({ id: cut.id, status: "queued" });
    const again = await post(`/jobs/drafts/${cut.id}/paste`, {
      targetDir: path("media", "two"),
      conflictPolicy: "ask",
    });
    expect(again.statusCode).toBe(409);
    expect(again.json()).toMatchObject({ error: { code: "INVALID_TRANSITION" } });
    const waiting = await draft("copy", "b.txt");
    const cleared = await app.inject({
      method: "DELETE",
      url: `/api/v1/jobs/${waiting.id}`,
      headers: { [CSRF_HEADER]: "1" },
    });
    expect(cleared.statusCode).toBe(204);
    expect(deps.events.ofType("job.removed").map((event) => event.jobId)).toEqual([waiting.id]);
  });

  it("answers a repeated cut paste under one idempotency key with the first job", async () => {
    const cut = await draft("cut", "a.txt");
    const send = () =>
      post(
        `/jobs/drafts/${cut.id}/paste`,
        { targetDir: path("media", "one"), conflictPolicy: "ask" },
        { "idempotency-key": "paste-0001" },
      );
    const first = await send();
    const retried = await send();
    expect(first.statusCode).toBe(200);
    expect(retried.statusCode).toBe(200);
    expect(retried.json()).toEqual(first.json());
    expect(deps.pool.workers).toHaveLength(1);
  });

  it("starts any waiting job through /start once per idempotency key; a clipboard draft asks by default", async () => {
    const cut = await draft("cut", "a.txt");
    const send = () =>
      post(
        `/jobs/drafts/${cut.id}/start`,
        { targetDir: path("media", "one") },
        { "idempotency-key": "start-0001" },
      );
    const first = await send();
    const retried = await send();
    expect(first.statusCode, first.body).toBe(200);
    expect(retried.json()).toEqual(first.json());
    expect(JobSchema.parse(first.json())).toMatchObject({
      id: cut.id,
      plan: { conflictPolicy: "ask", operations: [{ type: "move" }] },
    });
    const again = await post(`/jobs/drafts/${cut.id}/start`, { targetDir: path("media", "two") });
    expect(again.json()).toMatchObject({ error: { code: "INVALID_TRANSITION" } });
    expect((await post("/jobs/drafts/nope/start", { targetDir: path("media", "one") })).statusCode).toBe(404);
    expect((await post(`/jobs/drafts/${cut.id}/start`, {})).statusCode).toBe(400);
  });

  it("refuses invalid requests and unknown drafts", async () => {
    expect((await post("/jobs/drafts", { kind: "copy", sources: [] })).statusCode).toBe(400);
    expect((await post("/jobs/drafts", { kind: "move", sources: [path("media", "docs")] })).statusCode).toBe(
      400,
    );
    const unknown = await post("/jobs/drafts/nope/paste", {
      targetDir: path("media", "one"),
      conflictPolicy: "ask",
    });
    expect(unknown.statusCode).toBe(404);
    const missingTarget = await post(`/jobs/drafts/${(await draft("copy", "a.txt")).id}/paste`, {
      targetDir: path("media", "none"),
      conflictPolicy: "ask",
    });
    expect(missingTarget.statusCode).toBe(404);
  });
});
