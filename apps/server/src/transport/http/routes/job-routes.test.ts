import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  AllowAllAccessPolicy,
  LocalRootRegistry,
  SingleUserIdentityProvider,
  SystemClock,
} from "@fdash/adapters-node";
import { InMemoryUserSettingsRepository, RecordingLogger } from "@fdash/application/testing";
import { CSRF_HEADER, EntrySchema, encodeQuery, JobSchema, PlanSchema } from "@fdash/contracts";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createCore } from "../../../core/bootstrap.ts";
import { jobTestDeps } from "../../../test-support/job-test-deps.ts";
import { createHttpServer } from "../create-http-server.ts";

const BASE = fileURLToPath(new URL("../../../../../../.test-tmp/", import.meta.url));

describe("plan, job and upload routes", () => {
  let temp: string;
  let media: string;
  let app: FastifyInstance;
  let deps: ReturnType<typeof jobTestDeps>;

  beforeEach(async () => {
    mkdirSync(BASE, { recursive: true });
    temp = mkdtempSync(join(BASE, "job-routes-"));
    media = join(temp, "media");
    mkdirSync(join(media, "docs"), { recursive: true });
    mkdirSync(join(media, "out"));
    writeFileSync(join(media, "docs", "a.txt"), "aaaa");
    const clock = new SystemClock();
    deps = jobTestDeps(clock);
    const core = createCore({
      roots: new LocalRootRegistry([{ id: "media", path: media, writable: true }]),
      identity: new SingleUserIdentityProvider(),
      access: new AllowAllAccessPolicy(),
      logger: new RecordingLogger(),
      clock,
      settings: new InMemoryUserSettingsRepository(),
      ...deps,
      limits: { ...deps.limits, maxUploadBytes: 16 },
    });
    await core.coordinator.start();
    app = await createHttpServer(core, { publicUrl: null, version: "test", osPaths: [media] });
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
    rmSync(temp, { recursive: true, force: true });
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
    expect(job).toMatchObject({ id: plan.id, kind: "plan", status: "queued" });
    const again = JobSchema.parse((await post("/jobs", { planId: plan.id })).json());
    expect(again.id).toBe(job.id);
    expect(deps.pool.workers).toHaveLength(1);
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

  describe("upload", () => {
    const put = (dir: string, name: string, body: string, extra: Record<string, string> = {}) =>
      app.inject({
        method: "PUT",
        url: `/api/v1/fs/upload${encodeQuery({ dir, name, ...extra })}`,
        headers: { [CSRF_HEADER]: "1", "content-type": "application/octet-stream" },
        payload: Buffer.from(body),
      });

    it("streams a file into a folder and answers its entry", async () => {
      const response = await put("media:/out", "new file.txt", "hello");
      expect(response.statusCode).toBe(200);
      expect(EntrySchema.parse(response.json())).toMatchObject({ displayName: "new file.txt", size: 5 });
      expect(readFileSync(join(media, "out", "new file.txt"), "utf8")).toBe("hello");
    });

    it("refuses a file over the limit and an existing name, leaving no temporary file", async () => {
      const big = await put("media:/out", "big.bin", "x".repeat(17));
      expect(big.statusCode).toBe(400);
      expect(big.json()).toMatchObject({ error: { details: { reason: "tooLarge" } } });
      const taken = await put("media:/docs", "a.txt", "x");
      expect(taken.statusCode).toBe(409);
      const renamed = await put("media:/docs", "a.txt", "x", { conflict: "rename" });
      expect(EntrySchema.parse(renamed.json()).displayName).toBe("a (2).txt");
      expect(readdirSync(join(media, "out"))).toEqual([]);
    });

    it("needs the CSRF header", async () => {
      const response = await app.inject({
        method: "PUT",
        url: `/api/v1/fs/upload${encodeQuery({ dir: "media:/out", name: "x.txt" })}`,
        headers: { "content-type": "application/octet-stream" },
        payload: Buffer.from("x"),
      });
      expect(response.statusCode).toBe(403);
      expect(readdirSync(join(media, "out"))).toEqual([]);
    });
  });
});
