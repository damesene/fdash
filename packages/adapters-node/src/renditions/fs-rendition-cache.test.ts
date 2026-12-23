import { readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { ByteSource } from "@fdash-app/application";
import { FakeClock, RecordingLogger } from "@fdash-app/application/testing";
import { unwrap } from "@fdash-app/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTempDir, type TempDir } from "../test-support/temp-dir.ts";
import { FsRenditionCache } from "./fs-rendition-cache.ts";

const INFO = {
  format: "webp",
  width: 4,
  height: 2,
  sourceSize: { width: 4000, height: 2000 },
  placeholder: { format: "thumbhash", value: "AQI=" },
} as const;

async function bytesOf(source: ByteSource): Promise<number[]> {
  const all: number[] = [];
  for await (const chunk of source) all.push(...chunk);
  return all;
}

/** Rendition files below the cache folder (not the index). */
function files(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((name) => name.endsWith(".webp"));
}

describe("FsRenditionCache", () => {
  let temp: TempDir;
  let clock: FakeClock;
  const open = (maxBytes = 1_000) =>
    FsRenditionCache.open({
      dir: join(temp.path, "renditions"),
      maxBytes,
      clock,
      logger: new RecordingLogger(),
    });

  beforeEach(() => {
    temp = createTempDir("rendition-cache");
    clock = new FakeClock(1_000);
  });
  afterEach(() => temp.remove());

  it("stores renditions and failures and finds them again after a restart", async () => {
    const first = await open();
    unwrap(await first.store("a", INFO, new Uint8Array([1, 2, 3])));
    await first.storeFailure("b", "invalidInput");
    first.close();
    const cache = await open();
    expect(await cache.lookup(["a", "b", "c"])).toEqual(
      new Map([
        ["a", { kind: "ready", bytes: 3, ...INFO }],
        ["b", { kind: "failed", reason: "invalidInput" }],
      ]),
    );
    const read = unwrap(await cache.read("a"));
    expect(read.info).toEqual(INFO);
    expect(await bytesOf(read.bytes)).toEqual([1, 2, 3]);
    expect((await cache.read("b")).ok).toBe(false);
    expect(cache.totalBytes).toBe(3);
    cache.close();
  });

  it("evicts the renditions used longest ago once the limit is passed", async () => {
    const cache = await open(10);
    unwrap(await cache.store("old", INFO, new Uint8Array(4)));
    clock.advance(120_000);
    unwrap(await cache.store("used", INFO, new Uint8Array(4)));
    clock.advance(120_000);
    // Reading `old` makes it the most recently used one.
    unwrap(await cache.read("old"));
    clock.advance(120_000);
    unwrap(await cache.store("new", INFO, new Uint8Array(4)));
    expect([...(await cache.lookup(["old", "used", "new"])).keys()]).toEqual(["old", "new"]);
    expect(cache.totalBytes).toBe(8);
    expect(files(join(temp.path, "renditions"))).toHaveLength(2);
    cache.close();
  });

  it("forgets an entry whose file was deleted by hand, and starts empty without its folder", async () => {
    const cache = await open();
    unwrap(await cache.store("a", INFO, new Uint8Array(3)));
    for (const name of files(join(temp.path, "renditions"))) rmSync(join(temp.path, "renditions", name));
    expect((await cache.read("a")).ok).toBe(false);
    expect((await cache.lookup(["a"])).size).toBe(0);
    expect(cache.totalBytes).toBe(0);
    cache.close();
    rmSync(join(temp.path, "renditions"), { recursive: true });
    const fresh = await open();
    expect((await fresh.lookup(["a"])).size).toBe(0);
    fresh.close();
  });

  it("does not keep a rendition larger than the whole cache", async () => {
    const cache = await open(2);
    unwrap(await cache.store("a", INFO, new Uint8Array(3)));
    expect((await cache.lookup(["a"])).size).toBe(0);
    cache.close();
  });
});
