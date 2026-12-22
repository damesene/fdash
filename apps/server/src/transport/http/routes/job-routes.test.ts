import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { join } from "node:path";
import {
  AllowAllAccessPolicy,
  LocalRootRegistry,
  SingleUserIdentityProvider,
  SystemClock,
} from "@fdash-app/adapters-node";
import {
  InMemoryUserDataStore,
  InMemoryUserSettingsRepository,
  RecordingLogger,
} from "@fdash-app/application/testing";
import { CSRF_HEADER, EntrySchema, encodeQuery, JobSchema, PlanSchema } from "@fdash-app/contracts";
import { createCore } from "@fdash-app/core-api";
import {
  createPlan,
  createPlanJob,
  type JobId,
  OWNER_IDENTITY,
  type PlanId,
  unwrap,
  VfsPath,
} from "@fdash-app/domain";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { jobTestDeps } from "../../../test-support/job-test-deps.ts";
import { createTempDir, type TempDir } from "../../../test-support/temp-dir.ts";
import { createHttpServer } from "../create-http-server.ts";

/** Polls `condition` every 10 ms; fails after 5 s. */
async function until(condition: () => boolean): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error("Condition not reached in time");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

describe("plan, job and upload routes", () => {
  let temp: TempDir;
  let media: string;
  let app: FastifyInstance;
  let deps: ReturnType<typeof jobTestDeps>;
  /** How often the idempotency cache was entered: it reads the clock once per request (R-B4). */
  let idempotencyRuns: number;
  let core: ReturnType<typeof createCore>;

  beforeEach(async () => {
    temp = createTempDir("job-routes");
    media = join(temp.path, "media");
    mkdirSync(join(media, "docs"), { recursive: true });
    mkdirSync(join(media, "out"));
    writeFileSync(join(media, "docs", "a.txt"), "aaaa");
    const clock = new SystemClock();
    deps = jobTestDeps(clock);
    core = createCore({
      roots: new LocalRootRegistry([{ id: "media", path: media, writable: true }]),
      identity: new SingleUserIdentityProvider(),
      access: new AllowAllAccessPolicy(),
      logger: new RecordingLogger(),
      clock,
      settings: new InMemoryUserSettingsRepository(),
      userData: new InMemoryUserDataStore([]),
      ...deps,
      limits: { ...deps.limits, maxUploadBytes: 16 },
    });
    await core.coordinator.start();
    idempotencyRuns = 0;
    const idempotencyClock = {
      now: () => {
        idempotencyRuns += 1;
        return clock.now();
      },
    };
    app = await createHttpServer(core, {
      publicUrl: null,
      version: "test",
      osPaths: [media],
      clock: idempotencyClock,
    });
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
    temp.remove();
  });

  const post = (url: string, payload?: unknown, headers: Record<string, string> = {}) =>
    app.inject({
      method: "POST",
      url: `/api/v1${url}`,
      headers: { [CSRF_HEADER]: "1", ...headers },
      ...(payload === undefined ? {} : { payload: payload as Record<string, unknown> }),
    });
  const path = (rootId: string, ...segments: string[]) => ({ rootId, segments });

  async function transferPlan() {
    const response = await post("/plans/transfer", {
      kind: "copy",
      sources: [path("media", "docs", "a.txt")],
      targetDir: path("media", "out"),
      conflictPolicy: "ask",
    });
    expect(response.statusCode).toBe(200);
    return PlanSchema.parse(response.json());
  }

  it("builds a plan on the server, shows it, and submits it once per plan id", async () => {
    const plan = await transferPlan();
    expect(plan.operations).toEqual([
      { type: "copy", from: path("media", "docs", "a.txt"), to: path("media", "out", "a.txt") },
    ]);
    expect(plan.expiresAt).toBeGreaterThan(Date.now());
    const shown = await app.inject({ method: "GET", url: `/api/v1/plans/${plan.id}` });
    expect(PlanSchema.parse(shown.json()).id).toBe(plan.id);
    const first = await post("/jobs", { planId: plan.id });
    expect(first.statusCode).toBe(200);
    const job = JobSchema.parse(first.json());
    // The answer shows the job as scheduled: with a free slot it already runs.
    expect(job).toMatchObject({ id: plan.id, kind: "plan", status: "running" });
    const again = JobSchema.parse((await post("/jobs", { planId: plan.id })).json());
    expect(again.id).toBe(job.id);
    expect(deps.pool.workers).toHaveLength(1);
  });

  it("shows a writeFile operation's size and digest in jobs, never its content (P-13)", async () => {
    const content = new TextEncoder().encode("<movie><title>Alien</title></movie>");
    const plan = createPlan({
      id: "plan-nfo" as PlanId,
      title: "Write an .nfo file",
      origin: { kind: "plugin", pluginId: "movies" },
      operations: [{ type: "writeFile", path: unwrap(VfsPath.parseText("/media/out/movie.nfo")), content }],
      conflictPolicy: "skip",
    });
    const job = createPlanJob({ id: "job-nfo" as JobId, ownerId: OWNER_IDENTITY.id, plan, now: 1 });
    unwrap(await core.coordinator.submit(job));
    const listed = await app.inject({ method: "GET", url: "/api/v1/jobs" });
    const shown = await app.inject({ method: "GET", url: "/api/v1/jobs/job-nfo" });
    for (const body of [listed.body, shown.body]) {
      expect(body).not.toContain(Buffer.from(content).toString("base64"));
      expect(body).not.toContain("contentBase64");
    }
    expect(JobSchema.parse(shown.json()).plan?.operations).toEqual([
      {
        type: "writeFile",
        path: path("media", "out", "movie.nfo"),
        size: content.byteLength,
        sha256: createHash("sha256").update(content).digest("hex"),
      },
    ]);
  });

  it("lists, gets, cancels and removes jobs", async () => {
    const plan = await transferPlan();
    const job = JobSchema.parse((await post("/jobs", { planId: plan.id })).json());
    const listed = await app.inject({ method: "GET", url: "/api/v1/jobs?status=queued,running" });
    expect(listed.json()).toMatchObject({ jobs: [{ id: job.id }] });
    const running = JobSchema.parse(
      (await app.inject({ method: "GET", url: `/api/v1/jobs/${job.id}` })).json(),
    );
    expect(running.status).toBe("running");
    const cancelled = await post(`/jobs/${job.id}/cancel`);
    expect(JobSchema.parse(cancelled.json()).status).toBe("cancelling");
    deps.pool.workerFor(job.id as never)?.emit({ type: "result", status: "cancelled" });
    deps.pool
      .workerFor(job.id as never)
      ?.emit({ type: "exited", reason: "completed", exitCode: 0, signal: null });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const removed = await app.inject({
      method: "DELETE",
      url: `/api/v1/jobs/${job.id}`,
      headers: { [CSRF_HEADER]: "1" },
    });
    expect(removed.statusCode).toBe(204);
    expect((await app.inject({ method: "GET", url: `/api/v1/jobs/${job.id}` })).statusCode).toBe(404);
  });

  it("clears done and cancelled jobs, keeps the rest, and removes nothing more when repeated", async () => {
    const finish = async (status: "succeeded" | "cancelled" | "failed") => {
      const plan = await transferPlan();
      const job = JobSchema.parse((await post("/jobs", { planId: plan.id })).json());
      if (status === "cancelled") await post(`/jobs/${job.id}/cancel`);
      const worker = deps.pool.workerFor(job.id as never);
      worker?.emit(
        status === "failed"
          ? { type: "result", status, error: { code: "IO_ERROR", message: "disk" } }
          : { type: "result", status },
      );
      worker?.emit({ type: "exited", reason: "completed", exitCode: 0, signal: null });
      await until(() =>
        deps.events.ofType("job.updated").some((e) => e.job.id === job.id && e.job.status === status),
      );
      return job.id;
    };
    const done = await finish("succeeded");
    const cancelled = await finish("cancelled");
    const failed = await finish("failed");
    const first = await post("/jobs/clear-finished", undefined, { "idempotency-key": "clear-0001" });
    expect(first.json()).toEqual({ removed: 2 });
    for (const id of [done, cancelled]) {
      expect((await app.inject({ method: "GET", url: `/api/v1/jobs/${id}` })).statusCode).toBe(404);
    }
    expect((await app.inject({ method: "GET", url: `/api/v1/jobs/${failed}` })).statusCode).toBe(200);
    expect((await post("/jobs/clear-finished")).json()).toEqual({ removed: 0 });
  });

  it("retries a failed job as a new job, once per idempotency key, and keeps the failed one", async () => {
    const plan = await transferPlan();
    const job = JobSchema.parse((await post("/jobs", { planId: plan.id })).json());
    const worker = deps.pool.workerFor(job.id as never);
    worker?.emit({
      type: "result",
      status: "failed",
      error: { code: "PERMISSION_DENIED", message: "The target is read-only" },
    });
    worker?.emit({ type: "exited", reason: "completed", exitCode: 0, signal: null });
    await until(() => deps.events.ofType("job.updated").some((event) => event.job.status === "failed"));
    const send = () => post(`/jobs/${job.id}/retry`, undefined, { "idempotency-key": "retry-0001" });
    const first = await send();
    expect(first.statusCode).toBe(200);
    const retry = JobSchema.parse(first.json());
    expect(retry.id).not.toBe(job.id);
    expect(retry).toMatchObject({ kind: "plan", status: "running", plan: { conflictPolicy: "skip" } });
    expect((await send()).json()).toEqual(first.json());
    // Without a key a repeat still answers the same retry.
    expect(JobSchema.parse((await post(`/jobs/${job.id}/retry`)).json()).id).toBe(retry.id);
    expect(deps.pool.workers).toHaveLength(2);
    const failed = JobSchema.parse(
      (await app.inject({ method: "GET", url: `/api/v1/jobs/${job.id}` })).json(),
    );
    expect(failed).toMatchObject({
      status: "failed",
      retriedAs: retry.id,
      error: { code: "PERMISSION_DENIED" },
    });
    const running = await post(`/jobs/${retry.id}/retry`);
    expect(running.json()).toMatchObject({ error: { code: "INVALID_TRANSITION" } });
  });

  it("refuses invalid plans with the domain's errors", async () => {
    const missing = await post("/plans/transfer", {
      kind: "copy",
      sources: [path("media", "docs", "missing.txt")],
      targetDir: path("media", "out"),
      conflictPolicy: "ask",
    });
    expect(missing.statusCode).toBe(404);
    const expired = await post("/jobs", { planId: "nope" });
    expect(expired.json()).toMatchObject({ error: { code: "PLAN_EXPIRED" } });
  });

  it("builds a folder tree as one plan, once per idempotency key, and refuses a folder on a file", async () => {
    const body = { parent: path("media", "out"), folders: [["x", "y"], ["z"]] };
    const key = { "idempotency-key": "folders-0001" };
    const response = await post("/plans/folders", body, key);
    expect(response.statusCode).toBe(200);
    const plan = PlanSchema.parse(response.json());
    expect(plan.operations).toEqual([
      { type: "mkdir", path: path("media", "out", "x") },
      { type: "mkdir", path: path("media", "out", "z") },
      { type: "mkdir", path: path("media", "out", "x", "y") },
    ]);
    // A retry with the same key gets the same plan, not a second one.
    expect(PlanSchema.parse((await post("/plans/folders", body, key)).json()).id).toBe(plan.id);
    const onFile = await post("/plans/folders", { parent: path("media", "docs"), folders: [["a.txt"]] });
    expect(onFile.json()).toMatchObject({ error: { code: "ALREADY_EXISTS" } });
    const empty = await post("/plans/folders", { parent: path("media", "out"), folders: [[]] });
    expect(empty.statusCode).toBe(400);
  });

  describe("upload", () => {
    const put = (dir: string, name: string, body: string, extra: Record<string, string> = {}) =>
      app.inject({
        method: "PUT",
        url: `/api/v1/fs/upload${encodeQuery({ dir, name, ...extra })}`,
        headers: { [CSRF_HEADER]: "1", "content-type": "application/octet-stream" },
        payload: Buffer.from(body),
      });

    it("streams a file into a folder and answers its entry", async () => {
      const response = await put("/media/out", "new file.txt", "hello");
      expect(response.statusCode).toBe(200);
      expect(EntrySchema.parse(response.json())).toMatchObject({ displayName: "new file.txt", size: 5 });
      expect(readFileSync(join(media, "out", "new file.txt"), "utf8")).toBe("hello");
    });

    it("refuses a file over the limit and an existing name, leaving no temporary file", async () => {
      const big = await put("/media/out", "big.bin", "x".repeat(17));
      expect(big.statusCode).toBe(400);
      expect(big.json()).toMatchObject({ error: { details: { reason: "tooLarge" } } });
      const taken = await put("/media/docs", "a.txt", "x");
      expect(taken.statusCode).toBe(409);
      const renamed = await put("/media/docs", "a.txt", "x", { conflict: "rename" });
      expect(EntrySchema.parse(renamed.json()).displayName).toBe("a (2).txt");
      expect(readdirSync(join(media, "out"))).toEqual([]);
    });

    const putWithKey = (key: string, body: string) =>
      app.inject({
        method: "PUT",
        url: `/api/v1/fs/upload${encodeQuery({ dir: "/media/out", name: "x.txt" })}`,
        headers: {
          [CSRF_HEADER]: "1",
          "content-type": "application/octet-stream",
          "idempotency-key": key,
        },
        payload: Buffer.from(body),
      });

    it("replays a finished upload for its idempotency key, but never a failed one", async () => {
      const tooLarge = await putWithKey("upload-0001", "x".repeat(17));
      expect(tooLarge.statusCode).toBe(400);
      // The failure is not remembered: the retry with the same key writes.
      const first = await putWithKey("upload-0001", "first");
      expect(first.statusCode).toBe(200);
      const again = await putWithKey("upload-0001", "second");
      expect(again.statusCode).toBe(200);
      expect(again.json()).toEqual(first.json());
      expect(readFileSync(join(media, "out", "x.txt"), "utf8")).toBe("first");
      expect(readdirSync(join(media, "out"))).toEqual(["x.txt"]);
    });

    it("removes the temporary file when the client aborts, and a retry with the same key writes", async () => {
      await app.listen({ host: "127.0.0.1", port: 0 });
      const address = app.server.address();
      if (address === null || typeof address === "string") throw new Error("No port");
      const url = `/api/v1/fs/upload${encodeQuery({ dir: "/media/out", name: "x.txt" })}`;
      const headers = {
        [CSRF_HEADER]: "1",
        "content-type": "application/octet-stream",
        "idempotency-key": "upload-0002",
      };
      const request = httpRequest({
        host: "127.0.0.1",
        port: address.port,
        method: "PUT",
        path: url,
        headers: { ...headers, "content-length": "12" },
      });
      request.on("error", () => undefined);
      request.write("half ");
      const temporary = () =>
        readdirSync(join(media, "out")).filter((name) => name.startsWith(".fdash-upload-"));
      await until(() => temporary().length === 1);
      request.destroy();
      await until(() => readdirSync(join(media, "out")).length === 0);
      const retried = await putWithKey("upload-0002", "whole");
      expect(retried.statusCode).toBe(200);
      expect(readFileSync(join(media, "out", "x.txt"), "utf8")).toBe("whole");
    });

    it("runs a request with its own body when the attempt it waited for with the same key fails", async () => {
      await app.listen({ host: "127.0.0.1", port: 0 });
      const address = app.server.address();
      if (address === null || typeof address === "string") throw new Error("No port");
      const first = httpRequest({
        host: "127.0.0.1",
        port: address.port,
        method: "PUT",
        path: `/api/v1/fs/upload${encodeQuery({ dir: "/media/out", name: "x.txt" })}`,
        headers: {
          [CSRF_HEADER]: "1",
          "content-type": "application/octet-stream",
          "idempotency-key": "upload-0003",
          "content-length": "12",
        },
      });
      first.on("error", () => undefined);
      first.write("half ");
      const temporary = () =>
        readdirSync(join(media, "out")).filter((name) => name.startsWith(".fdash-upload-"));
      await until(() => temporary().length === 1);
      expect(idempotencyRuns).toBe(1);
      // The second request with the same key waits for the first one instead of writing.
      const second = putWithKey("upload-0003", "mine");
      await until(() => idempotencyRuns === 2);
      expect(temporary()).toHaveLength(1);
      // The first attempt fails (its client goes away); the waiting request runs with its own body.
      first.destroy();
      const response = await second;
      expect(response.statusCode).toBe(200);
      expect(idempotencyRuns).toBe(3);
      expect(EntrySchema.parse(response.json()).displayName).toBe("x.txt");
      expect(readFileSync(join(media, "out", "x.txt"), "utf8")).toBe("mine");
      expect(readdirSync(join(media, "out"))).toEqual(["x.txt"]);
      // Its success is the one remembered for the key.
      const replayed = await putWithKey("upload-0003", "other");
      expect(replayed.json()).toEqual(response.json());
      expect(readFileSync(join(media, "out", "x.txt"), "utf8")).toBe("mine");
    });

    it("needs the CSRF header", async () => {
      const response = await app.inject({
        method: "PUT",
        url: `/api/v1/fs/upload${encodeQuery({ dir: "/media/out", name: "x.txt" })}`,
        headers: { "content-type": "application/octet-stream" },
        payload: Buffer.from("x"),
      });
      expect(response.statusCode).toBe(403);
      expect(readdirSync(join(media, "out"))).toEqual([]);
    });
  });
});
