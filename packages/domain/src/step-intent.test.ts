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
    expect(stepLanded(intent, file({ size: 9, mtimeMs: 900_000 }), undefined)).toBe(true);
    // While the source exists, the same identity is another hard link, not a finished rename.
    expect(stepLanded(intent, file({ size: 9, mtimeMs: 900_000 }), file())).toBe(false);
    // Another item took the source's name since.
    expect(stepLanded(intent, file({ size: 9, mtimeMs: 900_000 }), file({ identity: "1:77" }))).toBe(true);
  });

  it("finds a copy by kind, size and time, with the tolerance file systems need", () => {
    const intent = stepIntent(file(), undefined);
    expect(stepLanded(intent, file({ identity: "1:99", mtimeMs: 98_500 }), file())).toBe(true);
    expect(stepLanded(intent, file({ identity: "1:99", mtimeMs: 97_000 }), file())).toBe(false);
    expect(stepLanded(intent, file({ identity: "1:99", size: 6 }), undefined)).toBe(false);
    expect(stepLanded(intent, file({ identity: "1:99", kind: "directory" }), undefined)).toBe(false);
    expect(stepLanded(intent, undefined, undefined)).toBe(false);
  });

  it("does not take an item that looked the same before the step as proof", () => {
    const intent = stepIntent(file(), file({ identity: "1:50" }));
    expect(intent.lookalike).toBe(true);
    expect(stepLanded(intent, file({ identity: "1:50" }), undefined)).toBe(false);
    expect(stepLanded(intent, file(), undefined)).toBe(true);
    // Once the copy is recorded as made, it is the copy.
    expect(stepLanded({ ...intent, copied: true }, file({ identity: "1:51" }), undefined)).toBe(true);
    expect(stepIntent(file(), file({ size: 1 })).lookalike).toBeUndefined();
  });

  it("knows a folder of which only the emptied source was left to remove", () => {
    const folder = file({ kind: "directory", mtimeMs: 1 });
    const intent = { ...stepIntent(folder, undefined), emptied: true as const };
    const target = file({ kind: "directory", identity: "2:7", mtimeMs: 900_000 });
    expect(stepLanded(intent, target, undefined)).toBe(true);
    expect(stepLanded(intent, target, folder)).toBe(false);
    expect(stepLanded(intent, file(), undefined)).toBe(false);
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
