import { appendFileSync, renameSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { testPath as p } from "@fdash-app/application/testing";
import { isMarkedItem, itemMark, mayBeOtherItem, unwrap } from "@fdash-app/domain";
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
   * milliseconds. On a filesystem that keeps no creation time it stays uncertain.
   */
  const changed = async (name: string) => {
    for (let attempt = 0; attempt < 500; attempt += 1) {
      utimesSync(join(temp.path, name), 2_000_000_000, 2_000_000_000);
      const entry = await stat(name);
      if (entry.born !== undefined && entry.bornUncertain === undefined) return entry;
    }
    return stat(name);
  };

  it("is uncertain when it may be the change time in its place", () => {
    expect(bornOf({ birthtimeNs: 5n, ctimeNs: 9n })).toEqual({ born: "5" });
    expect(bornOf({ birthtimeNs: 9n, ctimeNs: 9n })).toEqual({ born: "9", bornUncertain: true });
    expect(bornOf({ birthtimeNs: 0n, ctimeNs: 9n })).toEqual({});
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

  it.for([true, false])(
    "tells a new file from a deleted one whose number it got (the deleted one changed: %s)",
    async (grown, { skip }) => {
      let reused = 0;
      for (let round = 0; round < 20; round += 1) {
        writeFileSync(join(temp.path, "a.txt"), "content");
        const before = grown ? await changed("a.txt") : await stat("a.txt");
        if (before.born === undefined) return skip("This filesystem keeps no creation time.");
        // File times move in steps, and only a file made in a later one can be told from the first.
        for (let probe = before; probe.born === before.born; probe = await stat("probe")) {
          rmSync(join(temp.path, "probe"), { force: true });
          writeFileSync(join(temp.path, "probe"), "");
        }
        rmSync(join(temp.path, "a.txt"));
        writeFileSync(join(temp.path, "b.txt"), "another");
        const other = await stat("b.txt");
        if (other.identity === before.identity) reused += 1;
        expect(isMarkedItem(itemMark(before), other)).toBe(false);
        expect(mayBeOtherItem(itemMark(before), other)).toBe(true);
        rmSync(join(temp.path, "b.txt"));
      }
      if (reused === 0) skip("This filesystem gave no number of a deleted file to the next one.");
    },
  );
});
