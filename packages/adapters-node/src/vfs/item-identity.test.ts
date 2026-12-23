import { appendFileSync, renameSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { testPath as p } from "@fdash-app/application/testing";
import { unwrap } from "@fdash-app/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTempDir, type TempDir } from "../test-support/temp-dir.ts";
import { bornOf } from "./item-identity.ts";
import { LocalRootRegistry } from "./local-root-registry.ts";

describe("the creation time of an item", () => {
  let temp: TempDir;
  let roots: LocalRootRegistry;

  beforeEach(async () => {
    temp = createTempDir("item-identity");
    roots = await LocalRootRegistry.open([{ id: "media", path: temp.path, writable: true }]);
  });

  afterEach(async () => {
    await roots.dispose();
    temp.remove();
  });

  const stat = async (name: string) => {
    const at = p(`/media/${name}`);
    return unwrap(await unwrap(roots.provider(at.rootId)).stat(at));
  };

  /**
   * The item once its change time differs from its creation time: file times move in steps of some
   * milliseconds. A filesystem that keeps no creation time never gets there.
   */
  const changed = async (name: string) => {
    for (let attempt = 0; attempt < 500; attempt += 1) {
      utimesSync(join(temp.path, name), 2_000_000_000, 2_000_000_000);
      const entry = await stat(name);
      if (entry.born !== undefined) return entry;
    }
    return stat(name);
  };

  it("is known only when it cannot be the change time in its place", () => {
    expect(bornOf({ birthtimeNs: 5n, ctimeNs: 9n })).toBe("5");
    expect(bornOf({ birthtimeNs: 9n, ctimeNs: 9n })).toBeUndefined();
    expect(bornOf({ birthtimeNs: 0n, ctimeNs: 9n })).toBeUndefined();
  });

  it("stays the same when the item is renamed and edited", async () => {
    writeFileSync(join(temp.path, "a.txt"), "content");
    const before = await changed("a.txt");
    renameSync(join(temp.path, "a.txt"), join(temp.path, "b.txt"));
    appendFileSync(join(temp.path, "b.txt"), " and more");
    const after = await stat("b.txt");
    expect(after.identity).toBe(before.identity);
    expect(after.born).toBe(before.born);
  });

  it("tells a new file from a deleted one whose number it got", async () => {
    for (let round = 0; round < 20; round += 1) {
      writeFileSync(join(temp.path, "a.txt"), "content");
      const before = await changed("a.txt");
      rmSync(join(temp.path, "a.txt"));
      writeFileSync(join(temp.path, "b.txt"), "another");
      const other = await stat("b.txt");
      // The number is reused on ext4 and others; where it is not, the identity tells them apart.
      const same = other.identity === before.identity && other.born !== undefined;
      expect(same && other.born === before.born).toBe(false);
      rmSync(join(temp.path, "b.txt"));
    }
  });
});
