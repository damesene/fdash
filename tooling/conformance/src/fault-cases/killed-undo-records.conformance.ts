import { mkdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { useTestedCore } from "../harness/core.ts";
import { eachFile, expectFiles, makeFiles, nameOf } from "../harness/numbered-files.ts";
import { submitOperations } from "../harness/operations.ts";
import { jobIn, resume, retry, stopped, succeeded } from "../harness/requests.ts";
import { type RecordedMark, undoRecordsOf } from "../harness/undo-records.ts";

/** More than one group of 64 steps; the worker is held in the second one. */
const FILES = 140;
const HELD = 96;

/** What is kept for a later undo (ADR-0055) of a job that was killed on its way and went on. */
describe("a killed job records every file it moved", { timeout: 60_000 }, () => {
  const core = useTestedCore({ plugins: true, workerDisk: true, roots: [{ id: "media" }, { id: "other" }] });

  it.each([
    { how: "resume", root: "media" },
    { how: "resume", root: "other" },
    { how: "retry", root: "media" },
    { how: "retry", root: "other" },
  ])("after a $how, moved to '$root'", async ({ how, root }) => {
    const [from, to] = [`in-${how}-${root}`, `out-${how}-${root}`];
    await makeFiles(join(core().media, from), FILES);
    const out = join(core().root(root), to);
    await mkdir(out);
    const apart = root === "other" ? { apart: core().root("other") } : undefined;
    await core().disk.holdAt({ stopAt: nameOf(HELD) }, apart);
    let { id } = await submitOperations(core(), eachFile("move", FILES, from, [root, to]));
    await core().disk.untilHeld();
    if (how === "resume") {
      await core().kill();
      await core().disk.killHeld();
      await core().disk.setFaults(apart);
      await core().startAgain();
      await jobIn(core(), id, "interrupted");
      await resume(core(), id);
    } else {
      await core().disk.killHeld();
      await jobIn(core(), id, "failed");
      await core().disk.setFaults(apart);
      ({ id } = await retry(core(), id));
    }
    succeeded(await stopped(core(), id));
    await expectFiles(out, FILES);

    const { steps } = undoRecordsOf(core(), id);
    expect(steps).toHaveLength(FILES);
    for (const { ref, status, ending, intent, made, target } of steps) {
      const name = nameOf(Number.parseInt(ref, 10));
      expect([status, target], ref).toEqual(["done", `/${root}/${to}/${name}`]);
      const now = await stat(join(out, name), { bigint: true });
      const isNow = (mark: RecordedMark | undefined) => mark?.identity?.endsWith(`:${now.ino}`);
      expect(intent?.source.size, ref).toBe(Number(now.size));
      // A copy that a killed worker did not report is known by what it copied alone.
      if (root === "media")
        expect([isNow(intent?.source), ending ?? "renamed"], ref).toEqual([true, "renamed"]);
      else if (made !== undefined) expect([isNow(made), ending], ref).toEqual([true, "copied"]);
    }
    const known = steps.filter(({ made }) => made !== undefined);
    // Only those of the group that was cut off may miss it.
    expect(known.length).toBeGreaterThanOrEqual(root === "media" ? 0 : FILES - 64);
  });
});
