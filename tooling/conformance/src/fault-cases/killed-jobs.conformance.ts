import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, stat, unlink, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ConflictPolicyDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { useTestedCore } from "../harness/core.ts";
import { contentOf, eachFile, expectFiles, makeFiles, nameOf } from "../harness/numbered-files.ts";
import { at, submitOperations, type TestOperation } from "../harness/operations.ts";
import { jobIn, resume, retry, stopped, succeeded } from "../harness/requests.ts";
import type { StopPoint } from "../harness/worker-disk.ts";

/**
 * Few files, but more than one group of 64 steps: the worker is held at the step for file `HELD`, so the
 * first group has ended, the second is cut off in the middle and the rest has not begun.
 */
const FILES = 140;
const HELD = 96;
const GROUP = 64;
const LAST = FILES - 1;

/**
 * Jobs whose server or worker is killed at a known step, and which go on afterwards (brief 7.4): a step the
 * job did is found again by what it recorded before it, never done twice and never guessed.
 */
describe.each([{ synchronous: true }, { synchronous: false }])(
  "a killed job (synchronous file calls: $synchronous)",
  { timeout: 60_000 },
  ({ synchronous }) => {
    const core = useTestedCore({
      plugins: true,
      workerDisk: true,
      roots: [{ id: "media" }, { id: "other" }],
      settings: { jobs: { synchronousFileCalls: synchronous } },
    });

    let count = 0;
    /** Folders of its own for a case: `in` with the files, and an empty `out`. */
    async function prepare(outRoot = "media") {
      count += 1;
      const [from, to] = [`in${count}`, `out${count}`];
      const source = join(core().media, from);
      const out = join(core().root(outRoot), to);
      await makeFiles(source, FILES);
      await mkdir(out);
      const each = (type: "copy" | "move") => eachFile(type, FILES, from, [outRoot, to]);
      return { from, to, source, out, each };
    }

    /** Runs the job to `point` and kills its server, then its worker, which hears nothing while held. */
    async function killServer(
      operations: readonly TestOperation[],
      policy: ConflictPolicyDto = "ask",
      point: StopPoint = { stopAt: nameOf(HELD) },
    ): Promise<string> {
      await core().disk.holdAt(point);
      const { id } = await submitOperations(core(), operations, policy);
      await core().disk.untilHeld();
      await core().kill();
      await core().disk.killHeld();
      return id;
    }

    async function resumeAfterStart(id: string) {
      await core().startAgain();
      await jobIn(core(), id, "interrupted");
      await resume(core(), id);
      return stopped(core(), id);
    }

    /** Runs the job to file `HELD` and kills its worker. */
    async function failJob(operations: readonly TestOperation[], policy: ConflictPolicyDto, apart?: string) {
      await core().disk.holdAt({ stopAt: nameOf(HELD) }, apart === undefined ? {} : { apart });
      const { id } = await submitOperations(core(), operations, policy);
      await core().disk.killHeld();
      const failed = await jobIn(core(), id, "failed", "succeeded");
      expect(failed.error?.code).toBe("WORKER_CRASHED");
      return id;
    }

    const retryToEnd = async (id: string) => stopped(core(), (await retry(core(), id)).id);

    it.each(["one device", "two devices"])(
      "retries moves on %s after its worker was killed",
      async (devices) => {
        const apart = devices === "two devices" ? core().root("other") : undefined;
        const { source, out, each } = await prepare(apart === undefined ? "media" : "other");
        const failed = await failJob(each("move"), "ask", apart);
        await expectFiles(out, HELD);
        // Across devices the files of a group are copied first, and their sources are still there.
        expect(await readdir(source)).toHaveLength(FILES - (apart === undefined ? HELD : GROUP));
        const ended = await retryToEnd(failed);
        succeeded(ended);
        expect(ended.result?.itemsSkipped ?? 0).toBe(0);
        expect(await readdir(source)).toEqual([]);
        await expectFiles(out, FILES);
      },
    );

    // What follows does not depend on how the calls are made.
    if (!synchronous) return;

    it("resumes moves after its server was killed in the middle of a group", async () => {
      const { source, out, each } = await prepare();
      const id = await killServer(each("move"));
      await expectFiles(out, HELD);
      succeeded(await resumeAfterStart(id));
      expect(await readdir(source)).toEqual([]);
      await expectFiles(out, FILES);
    });

    it.each([
      { step: "begun", index: HELD + 1 },
      { step: "not begun", index: LAST },
    ])("does not report a file as moved that was lost for another reason (step $step)", async ({ index }) => {
      const { source, out, each } = await prepare();
      const id = await killServer(each("move"));
      await unlink(join(source, nameOf(index)));
      await writeFile(join(out, nameOf(index)), "someone else's file");
      const ended = await resumeAfterStart(id);
      expect([ended.status, ended.error?.code]).toEqual(["failed", "NOT_FOUND"]);
      expect(await readFile(join(out, nameOf(index)), "utf8")).toBe("someone else's file");
    });

    it.each(["skip", "overwrite"] as const)(
      "keeps every moved file when the user replaced copies before a retry with %s",
      async (policy) => {
        const { source, out, each } = await prepare("other");
        const failed = await failJob(each("move"), policy, core().root("other"));
        // The files of the group that was cut off: copied, and still at their sources.
        const both = (await readdir(source)).filter((name) => existsSync(join(out, name))).sort();
        expect(both).toHaveLength(HELD - GROUP);
        for (const name of both) {
          const { size, mtimeMs } = await stat(join(source, name));
          await writeFile(join(out, name), "U".repeat(size));
          await utimes(join(out, name), mtimeMs / 1000, mtimeMs / 1000);
        }
        const ended = await retryToEnd(failed);
        succeeded(ended);
        expect(ended.result?.itemsSkipped ?? 0).toBe(policy === "skip" ? both.length : 0);
        expect((await readdir(source)).sort()).toEqual(policy === "skip" ? both : []);
        for (let index = 0; index < FILES; index += 1) {
          const isLeft = policy === "skip" && both.includes(nameOf(index));
          const kept = join(isLeft ? source : out, nameOf(index));
          expect(await readFile(kept, "utf8")).toBe(contentOf(index));
        }
      },
    );

    it.each(["resume", "retry"] as const)(
      "keeps the originals in a %s when one was not copied, although the plan deletes them",
      async (how) => {
        const { from, source, out, each } = await prepare();
        const operations = [...each("copy"), { type: "delete", path: at("media", from) } as const];
        const id =
          how === "resume" ? await killServer(operations, "skip") : await failJob(operations, "skip");
        const last = join(out, nameOf(LAST));
        expect(existsSync(last)).toBe(false);
        await writeFile(last, "the user's");
        const ended = how === "resume" ? await resumeAfterStart(id) : await retryToEnd(id);
        succeeded(ended);
        // The file and the delete of its folder.
        expect(ended.result?.itemsSkipped).toBe(2);
        await expectFiles(source, FILES);
        expect(await readFile(last, "utf8")).toBe("the user's");
        expect(await readFile(join(out, nameOf(LAST - 1)), "utf8")).toBe(contentOf(LAST - 1));
      },
    );

    it("leaves no second copy when a copy with policy 'rename' is resumed", async () => {
      const { from, to, out } = await prepare();
      for (let index = 0; index < FILES; index += 2) await writeFile(join(out, nameOf(index)), "old");
      // Its copy has its name, and nobody has heard of it.
      const numbered = nameOf(HELD).replace(".txt", " (2).txt");
      const folder = { type: "copy", from: at("media", from), to: at("media", to) } as const;
      const id = await killServer([folder], "rename", { stopAfter: numbered });
      succeeded(await resumeAfterStart(id));
      const names = await readdir(out);
      expect(names.filter((name) => name.includes("(3)"))).toEqual([]);
      // Free names are taken as they are, the existing files get one numbered copy each.
      expect(names.filter((name) => name.includes("(2)"))).toHaveLength(FILES / 2);
      expect(names).toHaveLength(FILES * 1.5);
    });

    it("does not ask about files it copied itself when it is resumed", async () => {
      const { source, out, each } = await prepare();
      const id = await killServer(each("copy"));
      succeeded(await resumeAfterStart(id));
      await expectFiles(out, FILES);
      await expectFiles(source, FILES);
    });
  },
);
