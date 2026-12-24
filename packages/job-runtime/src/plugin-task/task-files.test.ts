import { RuntimeFailure } from "@fdash-app/adapters-node";
import type { OutgoingBinaryStream } from "@fdash-app/application";
import { FakeClock, InMemoryRootRegistry, InMemoryVfs } from "@fdash-app/application/testing";
import { ok, type RootId } from "@fdash-app/domain";
import { describe, expect, it, vi } from "vitest";
import { registryScope, TaskFiles } from "./task-files.ts";

const path = (rootId: string, ...names: string[]) => ({
  rootId,
  mounts: [],
  segments: names.map((val) => ({ tag: "text" as const, val })),
});

function setup(files = 3, paging: { readonly pageSize?: number } = {}) {
  const clock = new FakeClock();
  const vfs = new InMemoryVfs({ rootId: "media" as RootId, clock, ...paging }).seedFile(
    "/a.txt",
    "hello world",
  );
  for (let index = 0; index < files; index += 1)
    vfs.seedFile(`/many/f${String(index).padStart(5, "0")}`, "x");
  const chunks: Uint8Array[] = [];
  let ended = false;
  const stream: OutgoingBinaryStream = {
    id: 7,
    write: async (chunk) => void chunks.push(chunk),
    end: async () => {
      ended = true;
    },
    abort: () => undefined,
  };
  const abort = new AbortController();
  const taskFiles = new TaskFiles(registryScope(new InMemoryRootRegistry([vfs])), () => stream, abort.signal);
  return { taskFiles, vfs, abort, chunks, ended: () => ended };
}

async function failureCode(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
    return undefined;
  } catch (error) {
    return error instanceof RuntimeFailure ? error.error.code : "thrown";
  }
}

describe("TaskFiles", () => {
  it("stats and reads a file of a readable root over a stream", async () => {
    const { taskFiles, chunks, ended } = setup();
    expect(await taskFiles.stat(path("media", "a.txt"))).toMatchObject({
      name: { tag: "text", val: "a.txt" },
      kind: "file",
      size: 11,
    });
    expect(await taskFiles.read(path("media", "a.txt"), 6, 5)).toBe(7);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(new TextDecoder().decode(Buffer.concat(chunks))).toBe("world");
    expect(ended()).toBe(true);
  });

  it("lists a large folder in pages of a thousand entries", async () => {
    const { taskFiles } = setup(1_500);
    const first = await taskFiles.listDir(path("media", "many"));
    expect(first.entries).toHaveLength(1_000);
    expect(first.cursor).toBe("1000");
    const second = await taskFiles.listDir(path("media", "many"), first.cursor);
    expect(second.entries).toHaveLength(500);
    expect(second.cursor).toBeUndefined();
    expect(await failureCode(taskFiles.listDir(path("media", "many"), "x"))).toBe("invalidInput");
  });

  it("reads a folder once for all its pages, and again for a new listing", async () => {
    const { taskFiles, vfs } = setup(3_500);
    const list = vi.spyOn(vfs, "list");
    const names: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await taskFiles.listDir(path("media", "many"), cursor);
      for (const entry of page.entries) names.push(entry.name.tag === "text" ? entry.name.val : "");
      cursor = page.cursor;
    } while (cursor !== undefined);
    expect(names).toHaveLength(3_500);
    expect(new Set(names).size).toBe(3_500);
    expect(list).toHaveBeenCalledTimes(1);
    // A finished listing is not kept: listing again reads the folder again.
    await taskFiles.listDir(path("media", "many"));
    expect(list).toHaveBeenCalledTimes(2);
    // A cursor whose listing is gone (pushed out, or served already) still works: it reads again.
    expect((await taskFiles.listDir(path("media", "many"), "3000")).entries).toHaveLength(500);
  });

  it("lists every entry of a provider that pages by itself", async () => {
    const { taskFiles } = setup(1_500, { pageSize: 400 });
    const first = await taskFiles.listDir(path("media", "many"));
    expect(first.entries).toHaveLength(1_000);
    const second = await taskFiles.listDir(path("media", "many"), first.cursor);
    expect(second.entries).toHaveLength(500);
    expect(second.cursor).toBeUndefined();
    const names = [...first.entries, ...second.entries].map((entry) => entry.name.val);
    expect(new Set(names).size).toBe(1_500);
  });

  it("stops reading a provider's pages when the job is cancelled", async () => {
    const { taskFiles, vfs, abort } = setup(10, { pageSize: 4 });
    const pageOf = vfs.list.bind(vfs);
    const list = vi.spyOn(vfs, "list").mockImplementation((...args) => {
      const page = pageOf(...args);
      abort.abort();
      return page;
    });
    expect(await failureCode(taskFiles.listDir(path("media", "many")))).toBe("cancelled");
    expect(list).toHaveBeenCalledTimes(2);
  });

  it("fails a listing whose cursor repeats", async () => {
    const { taskFiles, vfs } = setup();
    const list = vi.spyOn(vfs, "list");
    // The third page ends the listing, so a loop fails the test instead of hanging it.
    list.mockResolvedValue(ok({ entries: [], complete: true }));
    for (let page = 0; page < 2; page += 1) {
      list.mockResolvedValueOnce(ok({ entries: [], complete: false, cursor: "again" }));
    }
    expect(await failureCode(taskFiles.listDir(path("media", "many")))).toBe("pluginError");
    expect(list).toHaveBeenCalledTimes(2);
  });

  it("denies roots the task may not read and invalid paths", async () => {
    const { taskFiles } = setup();
    expect(await failureCode(taskFiles.stat(path("secret", "a.txt")))).toBe("permissionDenied");
    expect(await failureCode(taskFiles.read(path("secret", "a.txt")))).toBe("permissionDenied");
    expect(await failureCode(taskFiles.stat(path("media", "..")))).toBe("invalidInput");
    expect(await failureCode(taskFiles.stat(path("media", "missing")))).toBe("notFound");
  });
});
