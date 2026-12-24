import { describe, expect, it } from "vitest";
import type { Entry } from "./entry.ts";
import { unwrap } from "./result.ts";
import {
  isMarkedItem,
  isUnchanged,
  itemMark,
  mayBeOtherItem,
  mayHaveGone,
  stepIntent,
  stepLanded,
  wasRenamed,
} from "./step-intent.ts";
import { VfsPath } from "./vfs-path.ts";

/** Long after every item here was made. */
const NOW = 1_700_000_000_000;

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
    born: "7",
    ...over,
  };
};

describe("evidence that a step was done", () => {
  it("finds a renamed item by its identity, also when its content changed since", () => {
    const intent = stepIntent(file(), undefined, NOW);
    expect(stepLanded(intent, file({ size: 9, mtimeMs: 900_000 }), undefined)).toBe(true);
    // While the source exists, the same identity is another hard link, not a finished rename.
    expect(stepLanded(intent, file({ size: 9, mtimeMs: 900_000 }), file())).toBe(false);
    // Another item took the source's name since.
    expect(stepLanded(intent, file({ size: 9, mtimeMs: 900_000 }), file({ identity: "1:77" }))).toBe(true);
  });

  it("does not take a new item with the source's old number for the source", () => {
    const intent = stepIntent(file(), undefined, NOW);
    const other = file({ size: 9, mtimeMs: 900_000, born: "8" });
    expect(stepLanded(intent, other, undefined)).toBe(false);
    expect(wasRenamed(intent, other, file({ identity: "1:77" }))).toBe(false);
    // Not even when it looks the same: the creation time says that it is another one.
    expect(stepLanded(intent, file({ born: "8" }), undefined)).toBe(false);
  });

  it("asks for the same size and time where a creation time is not known", () => {
    const unknown = (over: Partial<Entry> = {}): Entry => {
      const { born: _born, ...rest } = file(over);
      return rest;
    };
    for (const [source, target] of [
      [unknown(), unknown],
      [file(), unknown],
      [unknown(), file],
    ] as const) {
      const intent = stepIntent(source, undefined, NOW);
      expect(wasRenamed(intent, target(), undefined)).toBe(true);
      for (const change of [{ size: 9 }, { mtimeMs: 900_000 }, { kind: "directory" as const }]) {
        expect(wasRenamed(intent, target(change), undefined)).toBe(false);
        expect(stepLanded(intent, target(change), undefined)).toBe(false);
      }
    }
  });

  it("finds a copy by kind, size and time, with the tolerance file systems need", () => {
    const intent = stepIntent(file(), undefined, NOW);
    expect(stepLanded(intent, file({ identity: "1:99", mtimeMs: 98_500 }), file())).toBe(true);
    expect(stepLanded(intent, file({ identity: "1:99", mtimeMs: 97_000 }), file())).toBe(false);
    expect(stepLanded(intent, file({ identity: "1:99", size: 6 }), undefined)).toBe(false);
    expect(stepLanded(intent, file({ identity: "1:99", kind: "directory" }), undefined)).toBe(false);
    expect(stepLanded(intent, undefined, undefined)).toBe(false);
  });

  it("does not take an item that looked the same before the step as proof", () => {
    const intent = stepIntent(file(), file({ identity: "1:50" }), NOW);
    expect(intent.lookalike).toBe(true);
    expect(stepLanded(intent, file({ identity: "1:50" }), undefined)).toBe(false);
    expect(stepLanded(intent, file(), undefined)).toBe(true);
    // Once the copy is recorded as made, it is the copy.
    expect(stepLanded({ ...intent, copied: true }, file({ identity: "1:51" }), undefined)).toBe(true);
    expect(stepIntent(file(), file({ size: 1 }), NOW).lookalike).toBeUndefined();
  });

  it("knows a folder of which only the emptied source was left to remove", () => {
    const folder = file({ kind: "directory", mtimeMs: 1 });
    const intent = { ...stepIntent(folder, undefined, NOW), emptied: true as const };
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

  it.each([
    ["long before", `${NOW - 2_001}000001`, undefined],
    ["just before", `${NOW - 1_999}000001`, true],
    ["later, by a wrong clock", `${NOW + 60_000}000001`, true],
    ["at a whole 10 ms, as on FAT", "1600000000010000000", true],
    ["at a whole millisecond", "1600000000011000000", undefined],
    ["at an unknown time", undefined, undefined],
    ["at a time that is no number", "x", true],
  ])("says that a number and a creation time prove nothing: made %s", (_name, born, weak) => {
    const { born: _born, ...none } = file();
    expect(stepIntent(born === undefined ? none : { ...none, born }, undefined, NOW).weak).toBe(weak);
  });

  it("knows when the marked item may have gone to the target and another got its number and time", () => {
    const [strong, weak] = ["7", `${NOW}000000`].map((born) => stepIntent(file({ born }), undefined, NOW));
    if (strong === undefined || weak === undefined) throw new Error("no intents");
    const copy = file({ identity: "2:1", born: "9" });
    expect(mayHaveGone(weak, copy)).toBe(false);
    expect(mayHaveGone({ ...weak, copied: true }, copy)).toBe(true);
    // A rename on FAT keeps the creation time and changes the number.
    expect(mayHaveGone(weak, { ...copy, born: `${NOW}000000` })).toBe(true);
    // Elsewhere two items made in one step of the clock have the same one.
    const born = `${NOW}000001`;
    expect(mayHaveGone(stepIntent(file({ born }), undefined, NOW), { ...copy, born })).toBe(false);
    expect(mayHaveGone({ ...strong, copied: true }, copy)).toBe(false);
    expect(mayHaveGone(strong, { ...copy, born: "7" })).toBe(false);
  });

  describe("whether an item is the recorded one or another with its number", () => {
    const sure = file({ born: "7" });
    const unsure = file({ born: "7", bornUncertain: true });
    const laterSure = file({ born: "8" });
    const laterUnsure = file({ born: "8", bornUncertain: true });
    const { born: _born, ...none } = file();

    it.each([
      ["both certain, equal", sure, sure, true, false],
      ["written at once, untouched", unsure, unsure, true, false],
      ["written at once, changed since", unsure, sure, true, false],
      ["both certain, different", sure, laterSure, false, true],
      ["the new one written at once", sure, laterUnsure, false, true],
      ["the recorded one written at once", unsure, laterSure, false, true],
      ["both written at once", unsure, laterUnsure, false, true],
      ["no creation time now", sure, none, false, false],
      ["no creation time recorded", none, sure, false, false],
      ["another number", sure, file({ identity: "1:11" }), false, true],
    ])("%s", (_name, recorded, now, marked, other) => {
      expect(isMarkedItem(itemMark(recorded), now)).toBe(marked);
      expect(mayBeOtherItem(itemMark(recorded), now)).toBe(other);
    });

    it("finds a rename whose change time stands for the creation time by size and time", () => {
      const intent = stepIntent(unsure, undefined, NOW);
      expect(wasRenamed(intent, laterUnsure, undefined)).toBe(true);
      expect(wasRenamed(intent, { ...laterUnsure, size: 9 }, undefined)).toBe(false);
      expect(wasRenamed(intent, laterSure, undefined)).toBe(false);
    });
  });
});
