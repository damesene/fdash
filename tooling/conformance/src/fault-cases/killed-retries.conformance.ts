import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { useTestedCore } from "../harness/core.ts";
import { contentOf, eachFile, expectFiles, makeFiles, nameOf } from "../harness/numbered-files.ts";
import { submitOperations } from "../harness/operations.ts";
import { answerAll, jobIn, retry, succeeded } from "../harness/requests.ts";
import type { StopPoint } from "../harness/worker-disk.ts";

const FILES = 140;
/** Files whose names are taken in the target, by other files. */
const TAKEN = [10, 100, 130];
const isTaken = (index: number) => TAKEN.includes(index);
const numbered = (index: number) => nameOf(index).replace(".txt", " (2).txt");
const placeOf = (index: number) => (isTaken(index) ? numbered(index) : nameOf(index));

/** Where the worker is killed: before or after the file `index` gets its name in the target. */
interface Cut {
  readonly at: string;
  readonly index: number;
  readonly isDone: boolean;
}
const CUTS: readonly Cut[] = [
  { at: "before a file with a free name", index: 96, isDone: false },
  { at: "after a file with a free name", index: 96, isDone: true },
  { at: "before a file whose name is taken", index: 100, isDone: false },
  { at: "after a file whose name is taken", index: 100, isDone: true },
  // Between two devices the sources of the last group are all still there. With the last file itself a move on
  // one device would have nothing left to retry.
  { at: "after the last file but one", index: FILES - 2, isDone: true },
];
const TRANSFERS = [
  { type: "copy", devices: "one device" },
  { type: "move", devices: "one device" },
  { type: "move", devices: "two devices" },
] as const;

/**
 * A retry keeps the policy the user chose (brief 5.4). What the killed run had finished is not copied again
 * under another number and not asked about again, also when nobody heard of it before the kill.
 */
describe.each(["ask", "rename"] as const)("a retry with the policy '%s'", { timeout: 60_000 }, (policy) => {
  const core = useTestedCore({
    plugins: true,
    workerDisk: true,
    roots: [{ id: "media" }, { id: "other" }],
  });
  let count = 0;

  describe.each(TRANSFERS)("of a $type on $devices", ({ type, devices }) => {
    it.each(CUTS)("ends like an undisturbed run when it was killed $at", async ({ index, isDone }) => {
      count += 1;
      const [from, to] = [`in${count}`, `out${count}`];
      const target = devices === "two devices" ? "other" : "media";
      const source = join(core().media, from);
      const out = join(core().root(target), to);
      await makeFiles(source, FILES);
      await mkdir(out);
      for (const taken of TAKEN) await writeFile(join(out, nameOf(taken)), "the user's");

      const name = placeOf(index);
      const point: StopPoint = isDone ? { stopAfter: name } : { stopAt: name };
      await core().disk.holdAt(point, target === "other" ? { apart: core().root("other") } : {});
      const { id } = await submitOperations(core(), eachFile(type, FILES, from, [target, to]), policy);
      let isHeld = false;
      const before = answerAll(core(), id, "rename", () => isHeld);
      await core().disk.untilHeld();
      isHeld = true;
      const askedBefore = (await before).asked;
      await core().disk.killHeld();
      expect((await jobIn(core(), id, "failed", "succeeded")).error?.code).toBe("WORKER_CRASHED");

      const { job, asked } = await answerAll(core(), (await retry(core(), id)).id, "rename");
      succeeded(job);
      expect(job.result?.itemsSkipped ?? 0).toBe(0);
      const asks = (isAsked: (taken: number) => boolean) =>
        policy === "ask" ? TAKEN.filter(isAsked).map(nameOf) : [];
      expect(askedBefore).toEqual(asks((taken) => taken <= index));
      // The file at which it was cut off is asked about again only when it was not there yet.
      expect(asked).toEqual(asks((taken) => taken > index || (taken === index && !isDone)));

      const expected = new Map(TAKEN.map((taken) => [nameOf(taken), "the user's"]));
      for (let file = 0; file < FILES; file += 1) expected.set(placeOf(file), contentOf(file));
      expect((await readdir(out)).sort()).toEqual([...expected.keys()].sort());
      for (const [file, content] of expected) expect(await readFile(join(out, file), "utf8")).toBe(content);
      if (type === "copy") await expectFiles(source, FILES);
      else expect(await readdir(source)).toEqual([]);
    });
  });
});
