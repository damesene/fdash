import { describe, expect, it } from "vitest";
import type { Entry } from "./entry.ts";
import { unwrap } from "./result.ts";
import { isUnchanged, itemMark, stepIntent, stepLanded } from "./step-intent.ts";
import { VfsPath } from "./vfs-path.ts";

const file = (over: Partial<Entry> = {}): Entry => {
  const path = unwrap(VfsPath.parseText("/media/a.txt"));
  return {
    path,
    name: "a.txt" as Entry["name"],
    kind: "file",
    size: 5,
    mtimeMs: 100_000,
    isHidden: false,
    identity: "1:10",
    ...over,
  };
};

describe("evidence that a step was done", () => {
  it("finds a renamed item by its identity, also when its content changed since", () => {
    const intent = stepIntent(file(), undefined);
    expect(stepLanded(intent, file({ size: 9, mtimeMs: 900_000 }), true)).toBe(true);
    // While the source exists, the same identity is another hard link, not a finished rename.
    expect(stepLanded(intent, file({ size: 9, mtimeMs: 900_000 }), false)).toBe(false);
  });

  it("finds a copy by kind, size and time, with the tolerance file systems need", () => {
    const intent = stepIntent(file(), undefined);
    expect(stepLanded(intent, file({ identity: "1:99", mtimeMs: 98_500 }), false)).toBe(true);
    expect(stepLanded(intent, file({ identity: "1:99", mtimeMs: 97_000 }), false)).toBe(false);
    expect(stepLanded(intent, file({ identity: "1:99", size: 6 }), true)).toBe(false);
    expect(stepLanded(intent, file({ identity: "1:99", kind: "directory" }), true)).toBe(false);
    expect(stepLanded(intent, undefined, true)).toBe(false);
  });

  it("does not take an item that looked the same before the step as proof", () => {
    const intent = stepIntent(file(), file({ identity: "1:50" }));
    expect(intent.lookalike).toBe(true);
    expect(stepLanded(intent, file({ identity: "1:50" }), true)).toBe(false);
    expect(stepLanded(intent, file(), true)).toBe(true);
    expect(stepIntent(file(), file({ size: 1 })).lookalike).toBeUndefined();
  });

  it("knows a folder of which only the emptied source was left to remove", () => {
    const folder = file({ kind: "directory", mtimeMs: 1 });
    const intent = { ...stepIntent(folder, undefined), emptied: true as const };
    const target = file({ kind: "directory", identity: "2:7", mtimeMs: 900_000 });
    expect(stepLanded(intent, target, true)).toBe(true);
    expect(stepLanded(intent, target, false)).toBe(false);
    expect(stepLanded(intent, file(), true)).toBe(false);
  });

  it("notices any change of an item", () => {
    const mark = itemMark(file());
    expect(isUnchanged(mark, file())).toBe(true);
    for (const change of [{ size: 6 }, { mtimeMs: 100_001 }])
      expect(isUnchanged(mark, file(change))).toBe(false);
    // Some network filesystems give an unchanged file a new number.
    expect(isUnchanged(mark, file({ identity: "1:11" }))).toBe(true);
  });
});
