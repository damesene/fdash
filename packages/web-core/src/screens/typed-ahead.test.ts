import * as fc from "fast-check";
import { expect, it } from "vitest";
import { editOf, redone } from "./typed-ahead.ts";

it("does to another text what was done to the one before", () => {
  const cases: [string, string, { from: number; caret: number } | undefined, string, string][] = [
    ["Film", "Film!", { from: 4, caret: 5 }, "Aliens", "Aliens!"],
    ["Film", "F", { from: 0, caret: 1 }, "Aliens", "F"],
    ["Film", "F", { from: 1, caret: 1 }, "Aliens", "A"],
    ["Film", "Fil", { from: 4, caret: 3 }, "Aliens", "Alien"],
    ["F", "", { from: 1, caret: 0 }, "Aliens", ""],
    ["Film", "Fi-lm", { from: 2, caret: 3 }, "Aliens", "Al-iens"],
    ["Film", "Fi-lm", { from: 2, caret: 3 }, "A", "A-"],
    ["", "x", { from: 0, caret: 1 }, "Aliens", "Aliensx"],
    // Nobody knows where: the new text is meant.
    ["Film", "Films", undefined, "Aliens", "Films"],
  ];
  for (const [before, after, at, onto, result] of cases)
    expect(redone([editOf(before, after, at)], onto).text, `${before} to ${after}`).toBe(result);
});

it("answers the same text when nothing changed meanwhile, wherever letters were typed", async () => {
  const letters = fc.array(
    fc.record({ at: fc.nat(20), chosen: fc.nat(5), text: fc.string({ maxLength: 3 }) }),
  );
  await fc.assert(
    fc.property(fc.string(), letters, (begin, all) => {
      let now = begin;
      const edits = all.map(({ at, chosen, text }) => {
        const before = now;
        const from = Math.min(at, before.length);
        now = before.slice(0, from) + text + before.slice(from + chosen);
        return editOf(before, now, { from, caret: from + text.length });
      });
      expect(redone(edits, begin).text).toBe(now);
    }),
  );
});
