import { describe, expect, it, vi } from "vitest";
import { MAX_HELD, RenditionStore } from "./rendition-store.ts";

/** A store whose fetches the test answers; it records cancelled and released ones. */
function setup() {
  const pending = new Map<string, { resolve: (blob: Blob) => void; reject: (error: Error) => void }>();
  const aborted: string[] = [];
  const revoked: string[] = [];
  let made = 0;
  const store = new RenditionStore({
    fetch: (url, signal) =>
      new Promise<Blob>((resolve, reject) => {
        pending.set(url, { resolve, reject });
        signal.addEventListener("abort", () => {
          aborted.push(url);
          reject(new Error("aborted"));
        });
      }),
    createObjectUrl: () => {
      made += 1;
      return `blob:${String(made)}`;
    },
    revokeObjectUrl: (url) => revoked.push(url),
  });
  const answer = async (url: string) => {
    pending.get(url)?.resolve(new Blob(["x"]));
    for (let turn = 0; turn < 5; turn += 1) await Promise.resolve();
  };
  return { store, pending, aborted, revoked, answer };
}

describe("RenditionStore", () => {
  it("fetches a rendition once and hands out its object URL to every load of it", async () => {
    const { store, pending, answer } = setup();
    const first = store.load("a", "u/a");
    const second = store.load("a", "u/a");
    expect([...pending.keys()]).toEqual(["u/a"]);
    await answer("u/a");
    await expect(first).resolves.toBe("blob:1");
    await expect(second).resolves.toBe("blob:1");
  });

  it("keeps only the shown image and its neighbours, cancelling and releasing the rest", async () => {
    const { store, aborted, revoked, answer } = setup();
    void store.load("a", "u/a");
    void store.load("b", "u/b");
    await answer("u/a");
    // Stepped on from b to c: a is no longer next to the shown image.
    store.keep(["c", "d", "b"]);
    expect(store.keys).toEqual(["b"]);
    expect(revoked).toEqual(["blob:1"]);
    void store.load("c", "u/c");
    void store.load("d", "u/d");
    // Stepped far away: the fetches on their way are cancelled.
    store.keep(["x"]);
    expect(aborted).toEqual(["u/b", "u/c", "u/d"]);
    expect(store.keys).toEqual([]);
  });

  it("holds at most three renditions however they are asked for", () => {
    const { store, aborted } = setup();
    for (const key of ["a", "b", "c", "d", "e"]) void store.load(key, `u/${key}`);
    expect(store.keys).toHaveLength(MAX_HELD);
    expect(store.keys).toEqual(["c", "d", "e"]);
    expect(aborted).toEqual(["u/a", "u/b"]);
    store.keep(["a", "b", "c", "d"]);
    expect(store.keys).toEqual(["c"]);
  });

  it("answers undefined for a failed or cancelled read, and fetches again after a new URL", async () => {
    const { store, pending } = setup();
    const failed = store.load("a", "u/a");
    pending.get("u/a")?.reject(new Error("501"));
    await expect(failed).resolves.toBeUndefined();
    const dropped = store.load("b", "u/b");
    store.clear();
    await expect(dropped).resolves.toBeUndefined();
    // The file changed: another token, another fetch.
    void store.load("a", "u/a2");
    expect([...pending.keys()]).toContain("u/a2");
  });

  it("reads a renewed URL once when the held one fails (an expired token), and not the same one again", async () => {
    const { store, pending } = setup();
    const renewals: string[] = [];
    const loading = store.loadFresh("a", "u/old", async () => {
      renewals.push("asked");
      return "u/new";
    });
    pending.get("u/old")?.reject(new Error("403"));
    await vi.waitFor(() => expect(pending.has("u/new")).toBe(true));
    pending.get("u/new")?.resolve(new Blob(["x"]));
    await expect(loading).resolves.toBe("blob:1");
    expect(renewals).toEqual(["asked"]);
    const same = store.loadFresh("b", "u/b", async () => "u/b");
    pending.get("u/b")?.reject(new Error("broken"));
    await expect(same).resolves.toBeUndefined();
  });
});
