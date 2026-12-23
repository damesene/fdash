import { describe, expect, it } from "vitest";
import { createHttpCoreClient } from "./http-core-client.ts";
import type { FetchFunction } from "./http-route-transport.ts";

/** Answers from a list in order and records every request. */
function server(answers: { status: number; body?: unknown }[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetch: FetchFunction = (url, init) => {
    calls.push({ url, init });
    const answer = answers.shift() ?? { status: 500 };
    return Promise.resolve(
      new Response(answer.body === undefined ? null : JSON.stringify(answer.body), { status: answer.status }),
    );
  };
  const header = (index: number, name: string) => new Headers(calls[index]?.init.headers).get(name);
  const body = (index: number) => JSON.parse(calls[index]?.init.body as string) as unknown;
  return { calls, fetch, header, body };
}

let keys = 0;
const newKey = () => `key-${String(++keys).padStart(8, "0")}`;
const path = (rootId: string, ...segments: string[]) => ({ rootId, segments });
const draftJob = {
  id: "d1",
  kind: "plan",
  status: "draft",
  label: { kind: "copy", items: { names: ["a"], count: 1 } },
  draft: { kind: "transfer", mode: "copy", sources: [path("media", "a.txt")] },
  progress: { phase: "scanning", bytesDone: 0, itemsDone: 0 },
  createdAt: 1,
  attempt: 1,
};

describe("HttpCoreClient clipboard, tab sets and per-user data", () => {
  it("creates, extends and pastes drafts with an idempotency key on each call", async () => {
    const fake = server([
      { status: 200, body: draftJob },
      { status: 200, body: draftJob },
      { status: 200, body: { ...draftJob, id: "j2", status: "queued" } },
      { status: 200, body: { ...draftJob, status: "queued" } },
    ]);
    const client = createHttpCoreClient({ fetch: fake.fetch, newKey });
    expect(
      await client.createDraft({ body: { kind: "copy", sources: [path("media", "a.txt")] } }),
    ).toMatchObject({
      ok: true,
      value: { id: "d1", status: "draft" },
    });
    await client.addToDraft({ params: { id: "d1" }, body: { sources: [path("media", "b.txt")] } });
    const pasted = await client.pasteDraft({
      params: { id: "d1" },
      body: { targetDir: path("media", "out"), conflictPolicy: "ask" },
    });
    expect(pasted).toMatchObject({ ok: true, value: { id: "j2", status: "queued" } });
    const started = await client.startDraft({
      params: { id: "d1" },
      body: { targetDir: path("media", "out") },
    });
    expect(started).toMatchObject({ ok: true, value: { id: "d1", status: "queued" } });
    expect(fake.calls.map((call) => `${call.init.method} ${call.url}`)).toEqual([
      "POST /api/v1/jobs/drafts",
      "POST /api/v1/jobs/drafts/d1/add",
      "POST /api/v1/jobs/drafts/d1/paste",
      "POST /api/v1/jobs/drafts/d1/start",
    ]);
    expect(fake.body(2)).toEqual({ targetDir: path("media", "out"), conflictPolicy: "ask" });
    expect(fake.body(3)).toEqual({ targetDir: path("media", "out") });
    const sentKeys = fake.calls.map((_call, index) => fake.header(index, "idempotency-key"));
    expect(new Set(sentKeys).size).toBe(4);
  });

  it("reads and changes per-user data by key, with revisions in If-Match, reporting a conflict", async () => {
    const fake = server([
      { status: 200, body: { shape: "document", key: "notes", revision: 0, value: [] } },
      { status: 200, body: { shape: "document", key: "notes", revision: 1, value: ["a"] } },
      { status: 200, body: { id: "a", revision: 1, updatedAt: 1, value: 1 } },
      { status: 200, body: { id: "a", revision: 2, updatedAt: 2, value: 2 } },
      { status: 204 },
      {
        status: 409,
        body: { error: { code: "CONFLICT", message: "Changed", details: { currentRevision: 1 } } },
      },
    ]);
    const client = createHttpCoreClient({ fetch: fake.fetch, newKey });
    expect(await client.getUserData({ params: { key: "notes" } })).toMatchObject({
      ok: true,
      value: { revision: 0 },
    });
    await client.saveUserDocument({ params: { key: "notes" }, body: { value: ["a"] }, revision: 0 });
    await client.saveUserDataItem({ params: { key: "sets", id: "a" }, body: { value: 1 } });
    await client.saveUserDataItem({ params: { key: "sets", id: "a" }, body: { value: 2 }, revision: 1 });
    expect(await client.deleteUserDataItem({ params: { key: "sets", id: "a" }, revision: 2 })).toEqual({
      ok: true,
      value: null,
    });
    expect(fake.calls.map((call) => `${call.init.method} ${call.url}`)).toEqual([
      "GET /api/v1/me/data/notes",
      "PUT /api/v1/me/data/notes",
      "PUT /api/v1/me/data/sets/a",
      "PUT /api/v1/me/data/sets/a",
      "DELETE /api/v1/me/data/sets/a",
    ]);
    expect(fake.body(1)).toEqual({ value: ["a"] });
    expect([1, 2, 3, 4].map((index) => fake.header(index, "if-match"))).toEqual(['"0"', null, '"1"', '"2"']);
    expect(
      await client.saveUserDocument({ params: { key: "notes" }, body: { value: [] }, revision: 0 }),
    ).toMatchObject({
      ok: false,
      error: { kind: "api", code: "CONFLICT", details: { currentRevision: 1 } },
    });
  });
});
