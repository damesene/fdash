import { mkdir } from "node:fs/promises";
import { expectGone, expectSameFile, expectSameFolder } from "../disk-checks.ts";
import { copyFolder, removePath, writeBigFile, writeFolder } from "../fixtures.ts";
import { type BenchContext, diskPath, FIXTURES, runPlanJob, type Scenario, vfsPath } from "../scenario.ts";
import { mibPerSecond } from "../stats.ts";

const prepareSmallFiles = (context: BenchContext) =>
  writeFolder(
    diskPath(context.roots.a, FIXTURES.smallFiles),
    context.sizes.smallFiles,
    context.sizes.smallFileBytes,
    context.pattern,
  );

/** A fresh, empty target folder `work/<name>` in a root, made on disk before the timed part. */
async function freshTarget(context: BenchContext, root: "a" | "b", name: string): Promise<void> {
  const dir = diskPath(context.roots[root], FIXTURES.work, name);
  await removePath(dir);
  await mkdir(dir, { recursive: true });
}

const clearWork = async (context: BenchContext) => {
  await removePath(diskPath(context.roots.a, FIXTURES.work));
  await removePath(diskPath(context.roots.b, FIXTURES.work));
};

/** Every file of a folder per second, from the job's total time. */
const filesPerSecond = (files: number, ms: number) => (ms <= 0 ? 0 : files / (ms / 1000));

/** With `merge` a folder of its name is there already, so every file is a rename and a recorded step of its own. */
function moveScenario(id: string, title: string, targetRoot: "a" | "b", merge = false): Scenario {
  return {
    id,
    title,
    units: { ms: "ms", planMs: "ms", filesPerSecond: "1/s" },
    parameters: (sizes) => ({ files: sizes.smallFiles, fileBytes: sizes.smallFileBytes }),
    prepare: prepareSmallFiles,
    async before(context, repetition) {
      await freshTarget(context, targetRoot, `moved-${repetition}`);
      if (merge) await freshTarget(context, targetRoot, `moved-${repetition}/move-source-${repetition}`);
      const source = diskPath(context.roots.a, FIXTURES.work, `move-source-${repetition}`);
      await removePath(source);
      await copyFolder(diskPath(context.roots.a, FIXTURES.smallFiles), source);
    },
    async run(context, repetition) {
      const timing = await runPlanJob(context, "transferPlan", {
        kind: "move",
        sources: [vfsPath(context.roots.a, FIXTURES.work, `move-source-${repetition}`)],
        targetDir: vfsPath(context.roots[targetRoot], FIXTURES.work, `moved-${repetition}`),
        conflictPolicy: "overwrite",
      });
      return {
        ms: timing.totalMs,
        planMs: timing.planMs,
        filesPerSecond: filesPerSecond(context.sizes.smallFiles, timing.totalMs),
      };
    },
    async check(context, repetition) {
      const source = `move-source-${repetition}`;
      await expectGone(diskPath(context.roots.a, FIXTURES.work, source));
      await expectSameFolder(
        diskPath(context.roots.a, FIXTURES.smallFiles),
        diskPath(context.roots[targetRoot], FIXTURES.work, `moved-${repetition}`, source),
      );
    },
    after: clearWork,
    cleanup: clearWork,
  };
}

export const transferScenarios: readonly Scenario[] = [
  {
    id: "copy-small-files",
    title: "Copy a folder of 10,000 small files (job)",
    mustSee: "worker",
    units: { ms: "ms", planMs: "ms", filesPerSecond: "1/s" },
    parameters: (sizes) => ({ files: sizes.smallFiles, fileBytes: sizes.smallFileBytes }),
    prepare: prepareSmallFiles,
    before: (context, repetition) => freshTarget(context, "a", `copy-${repetition}`),
    async run(context, repetition) {
      const timing = await runPlanJob(context, "transferPlan", {
        kind: "copy",
        sources: [vfsPath(context.roots.a, FIXTURES.smallFiles)],
        targetDir: vfsPath(context.roots.a, FIXTURES.work, `copy-${repetition}`),
        conflictPolicy: "overwrite",
      });
      return {
        ms: timing.totalMs,
        planMs: timing.planMs,
        filesPerSecond: filesPerSecond(context.sizes.smallFiles, timing.totalMs),
      };
    },
    check: (context, repetition) =>
      expectSameFolder(
        diskPath(context.roots.a, FIXTURES.smallFiles),
        diskPath(context.roots.a, FIXTURES.work, `copy-${repetition}`, FIXTURES.smallFiles),
      ),
    after: clearWork,
    cleanup: clearWork,
  },
  {
    id: "copy-big-file",
    title: "Copy one 2 GiB file (job)",
    heavy: true,
    units: { ms: "ms", mibPerSecond: "MiB/s" },
    parameters: (sizes) => ({ bytes: sizes.bigCopyBytes }),
    prepare: (context) =>
      writeBigFile(diskPath(context.roots.a, FIXTURES.bigCopy), context.sizes.bigCopyBytes, context.pattern),
    before: (context, repetition) => freshTarget(context, "a", `big-${repetition}`),
    async run(context, repetition) {
      const timing = await runPlanJob(context, "transferPlan", {
        kind: "copy",
        sources: [vfsPath(context.roots.a, FIXTURES.bigCopy)],
        targetDir: vfsPath(context.roots.a, FIXTURES.work, `big-${repetition}`),
        conflictPolicy: "overwrite",
      });
      return { ms: timing.totalMs, mibPerSecond: mibPerSecond(context.sizes.bigCopyBytes, timing.totalMs) };
    },
    check: (context, repetition) =>
      expectSameFile(
        diskPath(context.roots.a, FIXTURES.bigCopy),
        diskPath(context.roots.a, FIXTURES.work, `big-${repetition}`, FIXTURES.bigCopy),
      ),
    after: clearWork,
    async cleanup(context) {
      await clearWork(context);
      await removePath(diskPath(context.roots.a, FIXTURES.bigCopy));
    },
  },
  moveScenario("move-within-root", "Move a folder of 10,000 small files within a root (job)", "a"),
  moveScenario(
    "merge-within-root",
    "Move 10,000 small files one by one into a folder that is there already (job)",
    "a",
    true,
  ),
  moveScenario("move-across-roots", "Move a folder of 10,000 small files to another root (job)", "b"),
  {
    id: "delete-small-files",
    title: "Delete a folder of 10,000 small files (job)",
    units: { ms: "ms", planMs: "ms", filesPerSecond: "1/s" },
    parameters: (sizes) => ({ files: sizes.smallFiles, fileBytes: sizes.smallFileBytes }),
    prepare: prepareSmallFiles,
    async before(context, repetition) {
      const target = diskPath(context.roots.a, FIXTURES.work, `delete-${repetition}`);
      await removePath(target);
      await copyFolder(diskPath(context.roots.a, FIXTURES.smallFiles), target);
    },
    async run(context, repetition) {
      const timing = await runPlanJob(context, "deletePlan", {
        paths: [vfsPath(context.roots.a, FIXTURES.work, `delete-${repetition}`)],
      });
      return {
        ms: timing.totalMs,
        planMs: timing.planMs,
        filesPerSecond: filesPerSecond(context.sizes.smallFiles, timing.totalMs),
      };
    },
    check: (context, repetition) =>
      expectGone(diskPath(context.roots.a, FIXTURES.work, `delete-${repetition}`)),
    after: clearWork,
    cleanup: clearWork,
  },
];
