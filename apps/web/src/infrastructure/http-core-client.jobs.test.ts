import { describe, expect, it } from "vitest";
import { createHttpCoreClient } from "./http-core-client.ts";
import type { FetchFunction } from "./http-route-transport.ts";

const job = {
  id: "j1",
  kind: "plan",
  status: "queued",
  label: { kind: "copy", items: { names: ["a"], count: 1 } },
  progress: { phase: "scanning", bytesDone: 0, itemsDone: 0 },
  createdAt: 1,
  attempt: 1,
};

/** Answers from a list in order; `"down"` simulates a network failure. */
function server(answers: ({ status: number; body?: unknown } | "down")[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetch: FetchFunction = (url, init) => {
    calls.push({ url, init });
    const answer = answers.shift();
    if (answer === undefined || answer === "down") return Promise.reject(new TypeError("Failed to fetch"));
    return Promise.resolve(
      new Response(answer.body === undefined ? null : JSON.stringify(answer.body), { status: answer.status }),
    );
  };
  const header = (index: number, name: string) => new Headers(calls[index]?.init.headers).get(name);
  return { calls, fetch, header };
}

let keys = 0;
const newKey = () => `key-${String(++keys).padStart(8, "0")}`;

describe("HttpCoreClient jobs and plans", () => {
  it("fills path parameters and sends an idempotency key with every change", async () => {
    const fake = server([
      { status: 200, body: job },
      { status: 200, body: { jobs: [job] } },
    ]);
    const client = createHttpCoreClient({ fetch: fake.fetch, newKey });
    expect((await client.cancelJob({ params: { id: "a/b" } })).ok).toBe(true);
    expect(fake.calls[0]?.url).toBe("/api/v1/jobs/a%2Fb/cancel");
    expect(fake.header(0, "idempotency-key")).toMatch(/^key-/);
    expect(fake.header(0, "x-fdash")).toBe("1");
    await client.listJobs({ query: { status: "queued,running" } });
    expect(fake.calls[1]?.url).toBe("/api/v1/jobs?status=queued%2Crunning");
    expect(fake.header(1, "idempotency-key")).toBeNull();
  });

  it("clears finished jobs with one idempotent POST", async () => {
    const fake = server([{ status: 200, body: { removed: 2 } }]);
    const client = createHttpCoreClient({ fetch: fake.fetch, newKey });
    expect(await client.clearFinishedJobs()).toEqual({ ok: true, value: { removed: 2 } });
    expect(fake.calls[0]?.url).toBe("/api/v1/jobs/clear-finished");
    expect(fake.calls[0]?.init.method).toBe("POST");
    expect(fake.header(0, "idempotency-key")).toMatch(/^key-/);
  });

  it("sends a change once more with the same key when the network failed, never twice after an answer", async () => {
    const fake = server(["down", { status: 200, body: job }]);
    const client = createHttpCoreClient({ fetch: fake.fetch, newKey });
    const submitted = await client.submitJob({ body: { planId: "p1" } });
    expect(submitted).toMatchObject({ ok: true, value: { id: "j1" } });
    expect(fake.calls).toHaveLength(2);
    expect(fake.header(1, "idempotency-key")).toBe(fake.header(0, "idempotency-key"));

    const refused = server([
      { status: 410, body: { error: { code: "PLAN_EXPIRED", message: "Expired" } } },
      { status: 200, body: job },
    ]);
    const again = createHttpCoreClient({ fetch: refused.fetch, newKey });
    expect(await again.submitJob({ body: { planId: "p1" } })).toMatchObject({
      ok: false,
      error: { code: "PLAN_EXPIRED" },
    });
    expect(refused.calls).toHaveLength(1);

    const reads = server(["down", { status: 200, body: job }]);
    const reader = createHttpCoreClient({ fetch: reads.fetch, newKey });
    expect(await reader.getJob({ params: { id: "j1" } })).toMatchObject({
      ok: false,
      error: { kind: "network" },
    });
    expect(reads.calls).toHaveLength(1);
  });

  it("reads an empty answer as null, starts an upload job and sends its files as raw bytes", async () => {
    const job = {
      id: "u1",
      kind: "upload",
      status: "running",
      label: {
        kind: "upload",
        items: { names: ["a b.txt"], count: 1 },
        target: { rootId: "media", segments: ["up"] },
      },
      progress: { phase: "working", bytesDone: 0, bytesTotal: 3, itemsDone: 0, itemsTotal: 1 },
      createdAt: 1,
      attempt: 1,
    };
    const fake = server([
      { status: 204 },
      { status: 200, body: { outcome: "started", job } },
      { status: 200, body: { job: { ...job, status: "succeeded" } } },
    ]);
    const client = createHttpCoreClient({ fetch: fake.fetch, newKey });
    expect(await client.discardJob({ params: { id: "j1" } })).toEqual({ ok: true, value: null });
    const request = {
      targetDir: { rootId: "media", segments: ["up"] },
      files: [{ path: ["a b.txt"], size: 3 }],
      folders: [],
      conflictPolicy: "ask" as const,
    };
    expect(await client.createUploadJob({ body: request })).toMatchObject({
      ok: true,
      value: { outcome: "started" },
    });
    expect(fake.calls[1]?.init.method).toBe("POST");
    expect(fake.calls[1]?.url).toBe("/api/v1/jobs/upload");
    expect(JSON.parse(fake.calls[1]?.init.body as string)).toEqual(request);
    const file = new File(["abc"], "a b.txt");
    expect(await client.sendUploadFile("u1", 0, file)).toMatchObject({
      ok: true,
      value: { job: { status: "succeeded" } },
    });
    expect(fake.calls[2]?.init.method).toBe("PUT");
    expect(fake.calls[2]?.url).toBe("/api/v1/jobs/u1/files/0");
    expect(fake.calls[2]?.init.body).toBe(file);
    expect(await client.sendUploadFile("u1", 0, { name: "x", size: 1 })).toMatchObject({
      ok: false,
      error: { kind: "protocol" },
    });
  });

  it("creates a download job and names the URL that streams its file (API 4.3.0)", async () => {
    const job = {
      id: "d1",
      kind: "download",
      status: "queued",
      label: { kind: "download", items: { names: ["photos"], count: 1 }, fileName: "photos.zip" },
      progress: { phase: "scanning", bytesDone: 0, itemsDone: 0 },
      createdAt: 1,
      attempt: 1,
    };
    const fake = server([{ status: 200, body: job }]);
    const client = createHttpCoreClient({ fetch: fake.fetch, newKey });
    const request = {
      sources: [{ rootId: "media", segments: ["photos"] }],
      pluginId: "archive-zip",
      operationId: "pack",
    };
    expect(await client.createDownloadJob({ body: request })).toMatchObject({
      ok: true,
      value: { kind: "download" },
    });
    expect(fake.calls[0]?.init.method).toBe("POST");
    expect(fake.calls[0]?.url).toBe("/api/v1/jobs/download");
    expect(JSON.parse(fake.calls[0]?.init.body as string)).toEqual(request);
    expect(client.downloadJobUrl("d1")).toBe("/api/v1/jobs/d1/download");
  });

  it("uploads a plugin package as raw bytes and manages plugins and the restart (API 4.2.0)", async () => {
    const restart = { status: "idle", pendingChanges: false, runningJobs: 0, startId: "s" };
    const staged = {
      token: "staged-token-0001",
      plugin: { id: "movies", name: "Movies", version: "1.0.0", permissions: { fs: "none", network: [] } },
      expiresAt: 5,
    };
    const fake = server([
      { status: 200, body: staged },
      { status: 204 },
      { status: 200, body: { ...restart, status: "restarting", mode: "afterJobs", requestedAt: 1 } },
    ]);
    const client = createHttpCoreClient({ fetch: fake.fetch, newKey });
    const file = new File(["zip"], "movies 1.0.fdash-plugin");
    expect(await client.installPlugin(file)).toEqual({ ok: true, value: staged });
    expect(fake.calls[0]?.init.method).toBe("POST");
    expect(fake.calls[0]?.url).toBe("/api/v1/plugins?name=movies%201.0.fdash-plugin");
    expect(fake.calls[0]?.init.body).toBe(file);
    expect(fake.header(0, "content-type")).toBe("application/octet-stream");
    expect(await client.cancelPluginChange({ params: { id: "movies" } })).toEqual({ ok: true, value: null });
    expect(fake.calls[1]?.init.method).toBe("DELETE");
    expect(fake.calls[1]?.url).toBe("/api/v1/plugins/movies/pending");
    expect((await client.requestRestart({ body: { mode: "afterJobs" } })).ok).toBe(true);
    expect(fake.calls[2]?.url).toBe("/api/v1/system/restart");
    expect(JSON.parse(fake.calls[2]?.init.body as string)).toEqual({ mode: "afterJobs" });
    expect(await client.installPlugin({ name: "x", size: 1 })).toMatchObject({
      ok: false,
      error: { kind: "protocol" },
    });
  });

  it("gives up on a request that never answers when its caller aborts, and does not send it again", async () => {
    const calls: RequestInit[] = [];
    // Never answers; fails only when the request is aborted, like the browser's fetch.
    const fetch: FetchFunction = (_url, init) => {
      calls.push(init);
      return new Promise((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      });
    };
    const client = createHttpCoreClient({ fetch, newKey });
    const controller = new AbortController();
    const pending = client.submitJob({ body: { planId: "p1" } }, { signal: controller.signal });
    controller.abort();
    expect(await pending).toEqual({
      ok: false,
      error: { kind: "network", message: "Aborted by the caller" },
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.signal?.aborted).toBe(true);
  });

  it("sends nothing for a request already given up on", async () => {
    const fake = server([{ status: 200, body: job }]);
    const controller = new AbortController();
    controller.abort();
    const result = await createHttpCoreClient({ fetch: fake.fetch, newKey }).answerJob(
      { params: { id: "j1" }, body: { questionId: "q1", resolution: "skip", applyToAll: false } },
      { signal: controller.signal },
    );
    expect(result.ok).toBe(false);
    expect(fake.calls).toHaveLength(0);
  });
});
