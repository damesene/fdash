import { mkdir, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { useTestedCore } from "../harness/core.ts";
import {
  answer,
  change,
  getJob,
  inMedia,
  jobIn,
  makePlan,
  refusal,
  stopped,
  submit,
  succeeded,
} from "../harness/requests.ts";
import { until } from "../harness/until.ts";

/**
 * A root that takes only names Windows does (G45): the job finds the others before it writes anything, and
 * asks. Not on Windows, where no root can hold such a source.
 */
describe.skipIf(process.platform === "win32")("names the target cannot store", () => {
  const core = useTestedCore({ roots: [{ id: "media" }, { id: "share", windowsNames: true }] });
  let count = 0;
  let name: string;

  beforeEach(async () => {
    count += 1;
    name = `docs${count}`;
    const docs = join(core().media, name);
    await mkdir(docs);
    for (const file of ["ok.txt", "a?.txt", "CON"]) await writeFile(join(docs, file), file);
  });

  async function copyDocs() {
    const targetDir = { rootId: "share", segments: [] };
    const copy = { kind: "copy", sources: [inMedia(name)], targetDir, conflictPolicy: "ask" };
    const { id } = await submit(core(), (await makePlan(core(), "transfer", copy)).id);
    return stopped(core(), id);
  }

  it("are asked about before anything is written, then renamed and skipped as answered", async () => {
    let job = await copyDocs();
    expect(await readdir(core().root("share"))).not.toContain(name);
    const asked: unknown[] = [];
    while (job.question !== undefined) {
      const { question } = job;
      if (question.kind !== "invalidName") throw new Error(`The job asks '${question.kind}'`);
      asked.push(question.source.segments.at(-1));
      const answered = await answer(core(), job, asked.at(-1) === "CON" ? "skip" : "rename");
      expect(answered.status).toBe(200);
      job = await until(
        () => getJob(core(), job.id),
        ({ status, question: next }) =>
          status === "succeeded" ||
          status === "failed" ||
          (next !== undefined && next.questionId !== question.questionId),
      );
    }
    succeeded(job);
    expect(asked.sort()).toEqual(["CON", "a?.txt"]);
    expect((await readdir(join(core().root("share"), name))).sort()).toEqual(["a_.txt", "ok.txt"]);
  });

  it("are not overwritten: an answer that does not fit the question is refused", async () => {
    const job = await copyDocs();
    await refusal(await answer(core(), job, "overwrite"), 400, "VALIDATION_ERROR");
    expect((await change(core(), "POST", `/jobs/${job.id}/cancel`)).status).toBe(200);
    await jobIn(core(), job.id, "cancelled");
    expect(await readdir(core().root("share"))).not.toContain(name);
  });
});
