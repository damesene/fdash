import { describe, expect, it } from "vitest";
import { HttpCoreClient } from "./http-core-client.ts";
import type { FetchFunction } from "./route-caller.ts";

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
const tabSet = { id: "work", name: "Work", panels: [[path("media")], []], updatedAt: 1, revision: 1 };

describe("HttpCoreClient clipboard, tab sets and bookmarks", () => {
  it("creates, extends and pastes drafts with an idempotency key on each call", async () => {
    const fake = server([
      { status: 200, body: draftJob },
      { status: 200, body: draftJob },
      { status: 200, body: { ...draftJob, id: "j2", status: "queued" } },
      { status: 200, body: { ...draftJob, status: "queued" } },
    ]);
    const client = new HttpCoreClient({ fetch: fake.fetch, newKey });
    expect(await client.createDraft({ kind: "copy", sources: [path("media", "a.txt")] })).toMatchObject({
      ok: true,
      value: { id: "d1", status: "draft" },
    });
    await client.addToDraft("d1", { sources: [path("media", "b.txt")] });
    const pasted = await client.pasteDraft("d1", { targetDir: path("media", "out"), conflictPolicy: "ask" });
    expect(pasted).toMatchObject({ ok: true, value: { id: "j2", status: "queued" } });
    const started = await client.startDraft("d1", { targetDir: path("media", "out") });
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

  it("creates a tab set without If-Match, replaces and deletes it with the revision", async () => {
    const fake = server([
      { status: 200, body: tabSet },
      { status: 200, body: { ...tabSet, revision: 2 } },
      { status: 204 },
      { status: 200, body: { tabSets: [tabSet] } },
    ]);
    const client = new HttpCoreClient({ fetch: fake.fetch, newKey });
    const body: Parameters<HttpCoreClient["saveTabSet"]>[1] = { name: "Work", panels: [[path("media")], []] };
    expect((await client.saveTabSet("work", body)).ok).toBe(true);
    expect(fake.header(0, "if-match")).toBeNull();
    expect((await client.saveTabSet("work", body, 1)).ok).toBe(true);
    expect(fake.header(1, "if-match")).toBe('"1"');
    expect(await client.deleteTabSet("work", 2)).toEqual({ ok: true, value: null });
    expect(fake.calls[2]?.init.method).toBe("DELETE");
    expect(fake.header(2, "if-match")).toBe('"2"');
    expect(await client.listTabSets()).toEqual({ ok: true, value: { tabSets: [tabSet] } });
    expect(fake.calls.map((call) => call.url)).toEqual([
      "/api/v1/me/tab-sets/work",
      "/api/v1/me/tab-sets/work",
      "/api/v1/me/tab-sets/work",
      "/api/v1/me/tab-sets",
    ]);
  });

  it("reads bookmarks and replaces them with If-Match, reporting a conflict with its revision", async () => {
    const list = [{ path: path("media", "Movies"), label: "Films" }];
    const fake = server([
      { status: 200, body: { revision: 0, bookmarks: [] } },
      { status: 200, body: { revision: 1, bookmarks: list } },
      {
        status: 409,
        body: { error: { code: "CONFLICT", message: "Changed", details: { currentRevision: 1 } } },
      },
    ]);
    const client = new HttpCoreClient({ fetch: fake.fetch, newKey });
    expect(await client.getBookmarks()).toEqual({ ok: true, value: { revision: 0, bookmarks: [] } });
    expect(await client.saveBookmarks({ bookmarks: list }, 0)).toEqual({
      ok: true,
      value: { revision: 1, bookmarks: list },
    });
    expect(fake.calls[1]?.init.method).toBe("PUT");
    expect(fake.header(1, "if-match")).toBe('"0"');
    expect(await client.saveBookmarks({ bookmarks: [] }, 0)).toMatchObject({
      ok: false,
      error: { kind: "api", code: "CONFLICT", details: { currentRevision: 1 } },
    });
  });

  it("reads and changes per-user data by key, with revisions in If-Match", async () => {
    const fake = server([
      { status: 200, body: { shape: "document", key: "notes", revision: 0, value: [] } },
      { status: 200, body: { shape: "document", key: "notes", revision: 1, value: ["a"] } },
      { status: 200, body: { id: "a", revision: 1, updatedAt: 1, value: 1 } },
      { status: 200, body: { id: "a", revision: 2, updatedAt: 2, value: 2 } },
      { status: 204 },
    ]);
    const client = new HttpCoreClient({ fetch: fake.fetch, newKey });
    expect(await client.getUserData("notes")).toMatchObject({ ok: true, value: { revision: 0 } });
    await client.saveUserDocument("notes", ["a"], 0);
    await client.saveUserDataItem("sets", "a", 1);
    await client.saveUserDataItem("sets", "a", 2, 1);
    expect(await client.deleteUserDataItem("sets", "a", 2)).toEqual({ ok: true, value: null });
    expect(fake.calls.map((call) => `${call.init.method} ${call.url}`)).toEqual([
      "GET /api/v1/me/data/notes",
      "PUT /api/v1/me/data/notes",
      "PUT /api/v1/me/data/sets/a",
      "PUT /api/v1/me/data/sets/a",
      "DELETE /api/v1/me/data/sets/a",
    ]);
    expect(fake.body(1)).toEqual({ value: ["a"] });
    expect([1, 2, 3, 4].map((index) => fake.header(index, "if-match"))).toEqual(['"0"', null, '"1"', '"2"']);
  });
});
