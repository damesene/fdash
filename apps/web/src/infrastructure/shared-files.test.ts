// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SHARE_CACHE,
  SHARE_NAME_HEADER,
  shareEntryPath,
  shareLandingUrl,
} from "./service-worker/sw-routing.ts";
import { CacheStorageSharedFiles } from "./shared-files.ts";

/** Cache Storage with one cache, as the service worker leaves it after a share. */
function fakeCaches() {
  const entries = new Map<string, Response>();
  const opened: string[] = [];
  const cache = {
    keys: () => Promise.resolve([...entries.keys()].map((url) => new Request(url))),
    match: (request: Request) => Promise.resolve(entries.get(request.url)?.clone()),
    delete: (request: Request) => Promise.resolve(entries.delete(request.url)),
  };
  return {
    caches: {
      open: (name: string) => {
        opened.push(name);
        return Promise.resolve(cache);
      },
    },
    opened,
    entries,
    put(id: string, index: number, name: string, body: string) {
      entries.set(
        new URL(shareEntryPath(id, index), window.location.origin).href,
        new Response(body, {
          headers: { [SHARE_NAME_HEADER]: encodeURIComponent(name), "content-type": "text/plain" },
        }),
      );
    },
  };
}

afterEach(() => vi.unstubAllGlobals());
beforeEach(() => window.history.replaceState(null, "", "/"));

describe("CacheStorageSharedFiles", () => {
  it("takes the files of one share in order, with their names", async () => {
    const fake = fakeCaches();
    fake.put("s1", 1, "b ä.txt", "B");
    fake.put("s1", 0, "a.txt", "A");
    fake.put("other", 0, "x.txt", "X");
    vi.stubGlobal("caches", fake.caches);
    const files = await new CacheStorageSharedFiles().take("s1");
    expect(files.map((file) => file.name)).toEqual(["a.txt", "b ä.txt"]);
    expect(await (files[1] as File).text()).toBe("B");
    expect(fake.opened).toEqual([SHARE_CACHE]);
  });

  it("reads the pending share from the page address and discards only that share", async () => {
    const fake = fakeCaches();
    fake.put("s1", 0, "a.txt", "A");
    fake.put("s2", 0, "b.txt", "B");
    vi.stubGlobal("caches", fake.caches);
    window.history.replaceState(null, "", shareLandingUrl("s1"));
    const source = new CacheStorageSharedFiles();
    expect(source.pendingShare()).toBe("s1");
    await source.discard("s1");
    expect(source.pendingShare()).toBeNull();
    expect([...fake.entries.keys()].map((url) => new URL(url).pathname)).toEqual([shareEntryPath("s2", 0)]);
  });

  it("has no files without Cache Storage or when it fails", async () => {
    vi.stubGlobal("caches", undefined);
    expect(await new CacheStorageSharedFiles().take("s1")).toEqual([]);
    vi.stubGlobal("caches", { open: () => Promise.reject(new Error("blocked")) });
    expect(await new CacheStorageSharedFiles().take("s1")).toEqual([]);
    await expect(new CacheStorageSharedFiles().discard("s1")).resolves.toBeUndefined();
  });
});
