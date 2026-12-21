import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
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
import { CSRF_HEADER, IDEMPOTENCY_KEY_HEADER, type JobDto } from "@fdash/contracts";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createCore } from "../../../core/bootstrap.ts";
import { jobTestDeps } from "../../../test-support/job-test-deps.ts";
import { createTempDir, type TempDir } from "../../../test-support/temp-dir.ts";
import { createHttpServer } from "../create-http-server.ts";

const target = { rootId: "media", segments: ["in"] };

describe("upload job routes (ADR-0029)", () => {
  let temp: TempDir;
  let media: string;
  let app: FastifyInstance;

  beforeEach(async () => {
    temp = createTempDir("upload-job-routes");
    media = join(temp.path, "media");
    mkdirSync(join(media, "in"), { recursive: true });
    mkdirSync(join(media, "ro"), { recursive: true });
    writeFileSync(join(media, "in", "old.txt"), "old");
    const clock = new SystemClock();
    const deps = jobTestDeps(clock);
    const core = createCore({
      roots: new LocalRootRegistry([
        { id: "media", path: media, writable: true },
        { id: "readonly", path: join(media, "ro"), writable: false },
      ]),
      identity: new SingleUserIdentityProvider(),
      access: new AllowAllAccessPolicy(),
      logger: new RecordingLogger(),
      clock,
      settings: new InMemoryUserSettingsRepository(),
      tabSets: new InMemoryTabSetRepository(),
      bookmarks: new InMemoryBookmarkRepository(),
      userData: new InMemoryUserDataStore([]),
      ...deps,
      limits: { ...deps.limits, maxUploadBytes: 1000 },
    });
    app = await createHttpServer(core, { publicUrl: null, version: "test", osPaths: [media] });
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
    temp.remove();
  });

  const create = (body: object, key?: string) =>
    app.inject({
      method: "POST",
      url: "/api/v1/jobs/upload",
      payload: body,
      headers: { [CSRF_HEADER]: "1", ...(key === undefined ? {} : { [IDEMPOTENCY_KEY_HEADER]: key }) },
    });
  const send = (id: string, index: number, payload: string, headers: Record<string, string> = {}) =>
    app.inject({
      method: "PUT",
      url: `/api/v1/jobs/${id}/files/${index}`,
      payload,
      headers: { [CSRF_HEADER]: "1", "content-type": "application/octet-stream", ...headers },
    });
  const started = (answer: { json: () => unknown }) => {
    const body = answer.json() as { outcome: string; job: JobDto };
    expect(body.outcome).toBe("started");
    return body.job;
  };

  it("runs an upload of several files and a folder tree as one job", async () => {
    const created = await create({
      targetDir: target,
      folders: [["tree", "empty"]],
      files: [
        { path: ["a.txt"], size: 1 },
        { path: ["tree", "b.txt"], size: 2 },
      ],
      conflictPolicy: "ask",
    });
    expect(created.statusCode).toBe(200);
    const job = started(created);
    expect(job).toMatchObject({
      kind: "upload",
      status: "running",
      label: { kind: "upload", items: { names: ["a.txt", "tree"], count: 2 }, target },
      progress: { bytesTotal: 3, itemsTotal: 2 },
    });
    expect((await send(job.id, 0, "A")).json()).toMatchObject({ job: { status: "running" } });
    const last = await send(job.id, 1, "BB");
    expect(last.json()).toMatchObject({
      job: { status: "succeeded", progress: { bytesDone: 3, itemsDone: 2 } },
    });
    expect(readFileSync(join(media, "in", "a.txt"), "utf8")).toBe("A");
    expect(readFileSync(join(media, "in", "tree", "b.txt"), "utf8")).toBe("BB");
    expect(readdirSync(join(media, "in", "tree")).sort()).toEqual(["b.txt", "empty"]);
    const listed = (await app.inject({ method: "GET", url: "/api/v1/jobs" })).json<{ jobs: JobDto[] }>();
    expect(listed.jobs.filter((entry) => entry.kind === "upload")).toHaveLength(1);
  });

  it("answers existing names instead of a job, and nothing is created", async () => {
    const answer = await create({
      targetDir: target,
      folders: [["new-folder"]],
      files: [
        { path: ["fresh.txt"], size: 1 },
        { path: ["old.txt"], size: 1 },
      ],
      conflictPolicy: "ask",
    });
    expect(answer.json()).toEqual({ outcome: "exists", files: [1] });
    expect(existsSync(join(media, "in", "new-folder"))).toBe(false);
    const jobs = (await app.inject({ method: "GET", url: "/api/v1/jobs" })).json<{ jobs: JobDto[] }>();
    expect(jobs.jobs).toEqual([]);
  });

  it("is idempotent: a repeated create answers the same job, a repeated file is not written twice", async () => {
    const body = {
      targetDir: target,
      folders: [],
      files: [{ path: ["once.txt"], size: 4 }],
      conflictPolicy: "ask",
    };
    const first = started(await create(body, "upload-create-1"));
    const again = started(await create(body, "upload-create-1"));
    expect(again.id).toBe(first.id);
    expect((await send(first.id, 0, "ONCE")).statusCode).toBe(200);
    const repeated = await send(first.id, 0, "LATE");
    expect(repeated.statusCode).toBe(200);
    expect(readFileSync(join(media, "in", "once.txt"), "utf8")).toBe("ONCE");
  });

  it("keeps the limits and checks: size, read-only roots, traversal, order, CSRF", async () => {
    const tooLarge = await create({
      targetDir: target,
      folders: [],
      files: [{ path: ["big.bin"], size: 1001 }],
      conflictPolicy: "ask",
    });
    expect(tooLarge.statusCode).toBe(400);
    const readOnly = await create({
      targetDir: { rootId: "readonly", segments: [] },
      folders: [],
      files: [{ path: ["x"], size: 1 }],
      conflictPolicy: "ask",
    });
    expect(readOnly.json()).toMatchObject({ error: { code: "ROOT_READ_ONLY" } });
    for (const name of ["..", ".", "a/b"]) {
      const traversal = await create({
        targetDir: target,
        folders: [],
        files: [{ path: [name], size: 1 }],
        conflictPolicy: "ask",
      });
      expect(traversal.statusCode, name).toBe(400);
    }
    const noCsrf = await app.inject({
      method: "POST",
      url: "/api/v1/jobs/upload",
      payload: { targetDir: target, folders: [], files: [{ path: ["x"], size: 1 }], conflictPolicy: "ask" },
    });
    expect(noCsrf.statusCode).toBe(403);
    const job = started(
      await create({
        targetDir: target,
        folders: [],
        files: [
          { path: ["1"], size: 1 },
          { path: ["2"], size: 1 },
        ],
        conflictPolicy: "ask",
      }),
    );
    expect((await send(job.id, 1, "2")).json()).toMatchObject({ error: { code: "VALIDATION_ERROR" } });
    const sendNoCsrf = await app.inject({
      method: "PUT",
      url: `/api/v1/jobs/${job.id}/files/0`,
      payload: "1",
      headers: { "content-type": "application/octet-stream" },
    });
    expect(sendNoCsrf.statusCode).toBe(403);
  });

  it("cancels: the job is cancelled and later files are refused", async () => {
    const job = started(
      await create({
        targetDir: target,
        folders: [],
        files: [
          { path: ["1"], size: 1 },
          { path: ["2"], size: 1 },
        ],
        conflictPolicy: "ask",
      }),
    );
    await send(job.id, 0, "1");
    const cancelled = await app.inject({
      method: "POST",
      url: `/api/v1/jobs/${job.id}/cancel`,
      headers: { [CSRF_HEADER]: "1" },
    });
    expect(cancelled.json()).toMatchObject({ status: "cancelled" });
    expect((await send(job.id, 1, "2")).json()).toMatchObject({ error: { code: "INVALID_TRANSITION" } });
    expect(readdirSync(join(media, "in")).sort()).toEqual(["1", "old.txt"]);
  });
});
