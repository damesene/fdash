import { type DirectoryListing, type DomainError, ok, type Result, unwrap } from "@fdash-app/domain";
import { describe, expect, it } from "vitest";
import { listAllEntries, listingPages } from "./listing-pages.ts";
import type { ListOptions } from "./ports/vfs-provider.ts";
import { FakeClock } from "./testing/fake-clock.ts";
import { InMemoryVfs } from "./testing/in-memory-vfs.ts";
import { testPath as p } from "./testing/test-path.ts";

function paging(files: number, pageSize: number): InMemoryVfs {
  const vfs = new InMemoryVfs({ rootId: "media" as never, clock: new FakeClock(), pageSize });
  for (let index = 0; index < files; index += 1) vfs.seedFile(`/many/f${index}`, "x");
  return vfs;
}

/** A provider whose page after `cursor` is empty and names the cursor `next` gives. */
function scripted(next: Readonly<Record<string, string>>) {
  const asked: string[] = [];
  const list = (_dir: unknown, options?: ListOptions): Promise<Result<DirectoryListing, DomainError>> => {
    const cursor = options?.cursor ?? "start";
    // A loop fails the test here instead of hanging it.
    if (asked.length > 10) throw new Error("the listing is read forever");
    asked.push(cursor);
    const following = next[cursor];
    return Promise.resolve(
      ok(
        following === undefined
          ? { entries: [], complete: true }
          : { entries: [], complete: false, cursor: following },
      ),
    );
  };
  return { provider: { list }, asked };
}

describe("listAllEntries", () => {
  it("reads every page of a folder, each entry once", async () => {
    const entries = unwrap(await listAllEntries(paging(8, 3), p("/media/many")));
    expect(entries.map((entry) => entry.name)).toEqual(["f0", "f1", "f2", "f3", "f4", "f5", "f6", "f7"]);
  });

  it("stops between two pages when it is cancelled", async () => {
    const vfs = paging(8, 3);
    const ignore = () => undefined;
    const signal = { aborted: false, addEventListener: ignore, removeEventListener: ignore };
    let pages = 0;
    const provider = {
      list: (...args: Parameters<InMemoryVfs["list"]>) => {
        pages += 1;
        const page = vfs.list(...args);
        if (pages === 2) signal.aborted = true;
        return page;
      },
    };
    const listed = await listAllEntries(provider, p("/media/many"), { signal });
    expect(!listed.ok && listed.error.code).toBe("CANCELLED");
    expect(pages).toBe(3);
  });

  it("refuses a cursor that repeats, at once or after other pages", async () => {
    for (const [next, asked] of [
      [{ start: "a", a: "a" }, ["start", "a"]],
      [{ start: "a", a: "b", b: "c", c: "a" }, ["start", "a", "b", "c"]],
    ] as const) {
      const script = scripted(next);
      const listed = await listAllEntries(script.provider, p("/media/many"));
      expect(!listed.ok && listed.error).toMatchObject({
        code: "PLUGIN_ERROR",
        details: { path: "/media/many" },
      });
      expect(script.asked).toEqual(asked);
    }
  });
});

describe("listingPages", () => {
  it("refuses a page that names the cursor it was asked with", async () => {
    const script = scripted({ a: "a" });
    const pages = listingPages(script.provider, p("/media/many"), { cursor: "a" });
    const first = await pages.next();
    expect(first.value?.ok).toBe(false);
    expect(script.asked).toEqual(["a"]);
  });
});
